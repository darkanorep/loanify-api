const crypto = require("crypto");
const { addToken, removeToken } = require("../lib/activeTokens");
const prisma = require("../lib/prisma");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { sendOtp } = require("../lib/mailer");
const OTP_COOLDOWN_MS = 60 * 1000;

const generateOtp = () => Math.floor(100000 + Math.random() * 900000).toString();

const getMe = async (req, res) => {
  try {
    // req.user must be populated by your auth middleware (verifyToken)
    if (!req.user) {
      return res
        .status(401)
        .json({ error: "Session expired or invalid token." });
    }
    return res.json({ user: req.user });
  } catch (err) {
    return res.status(401).json({ error: "Unauthorized" });
  }
};

const register = async (req, res) => {
  try {
    const {
      first_name,
      middle_name,
      last_name,
      email,
      phone_country_code,
      phone_number,
      username,
      password,
    } = req.body;

    const existingUser = await prisma.user.findUnique({
      where: { email: email },
    });

    if (existingUser) {
      return res.status(400).json({
        error: "An account with this email is already registered.",
      });
    }

    const hashed = await bcrypt.hash(password, 10);
    const otp = generateOtp();
    const otp_expires = new Date(Date.now() + 10 * 60 * 1000);

    await prisma.user.create({
      data: {
        first_name,
        middle_name,
        last_name,
        email,
        phone_country_code,
        phone_number,
        username,
        password: hashed,
        otp,
        otp_expires,
      },
    });

    await sendOtp(email, otp);

    res
      .status(201)
      .json({
        message: "Registered successfully. Check your email for the OTP.",
      });
  } catch (err) {
    // Safely extract the target, defaulting to 'credential' if missing
    const target = err.meta?.target;

    // Check if it's an array (e.g., ['email']), a string, or fallback
    let field = "credential";
    if (Array.isArray(target)) {
      field = target[0];
    } else if (typeof target === "string") {
      // Optionally split "User_email_key" to just extract "email"
      field = target.split("_")[1] || target;
    }

    return res.status(400).json({
      error: `An account with this ${field} already exists.`,
    });
  }
};

const verifyOtp = async (req, res) => {
  try {
    const { email, otp } = req.body;

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) return res.status(404).json({ error: "User not found" });
    if (user.is_verified)
      return res.status(400).json({ error: "User already verified" });
    if (user.otp !== otp) return res.status(400).json({ error: "Invalid OTP" });
    if (new Date() > user.otp_expires)
      return res.status(400).json({ error: "OTP has expired" });

    await prisma.user.update({
      where: { email },
      data: { is_verified: true, otp: null, otp_expires: null },
    });

    res.json({ message: "Email verified successfully. You can now log in." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

const resendOtp = async (req, res) => {
  try {
    const { email } = req.body;
    if (typeof email !== "string" || !email) {
      return res.status(400).json({ error: "Email is required" });
    }

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) return res.status(404).json({ error: "User not found" });
    if (user.is_verified)
      return res.status(400).json({ error: "User already verified" });

    const now = Date.now();
    const otp = generateOtp();
    const otp_expires = new Date(now + 10 * 60 * 1000);

    // Updates only if the cooldown has passed, so parallel requests can't both send.
    const { count } = await prisma.user.updateMany({
      where: {
        id: user.id,
        OR: [
          { otp_sent_at: null },
          { otp_sent_at: { lte: new Date(now - OTP_COOLDOWN_MS) } },
        ],
      },
      data: { otp, otp_expires, otp_sent_at: new Date(now) },
    });

    if (count === 0) {
      // otp_sent_at can be stale if a parallel request has just sent a code.
      const elapsed = now - (user.otp_sent_at?.getTime() ?? now);
      const wait = Math.max(1, Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000));
      res.set("Retry-After", String(wait));
      return res
        .status(429)
        .json({ error: `Please wait ${wait} seconds before requesting a new code` });
    }

    try {
      await sendOtp(email, otp);
    } catch (mailError) {
      // The email didn't go out, so let the user retry right away.
      await prisma.user.update({
        where: { id: user.id },
        data: { otp_sent_at: null },
      });
      throw mailError;
    }

    res.json({ message: "OTP resent successfully." });
  } catch (err) {
    console.error("resendOtp failed:", err);
    res.status(500).json({ error: "Couldn't resend the code. Please try again." });
  }
};

const login = async (req, res) => {
  try {
    const { username: identifier, password } = req.body;
    const loginValue = String(identifier ?? "").trim();

    // Reject missing values and objects such as { "not": "" }, which would act as a Prisma filter.
    if (
      typeof loginValue !== "string" ||
      typeof password !== "string" ||
      !loginValue ||
      !password
    ) {
      return res
        .status(400)
        .json({ error: "Username and password are required" });
    }

    const user = await prisma.user.findFirst({
      where: {
        OR: [
          { username: loginValue },
          { email: { equals: loginValue, mode: "insensitive" } },
        ],
      },
    });

    // Adjust to match your existing password check and column name.
    const passwordOk = user && (await bcrypt.compare(password, user.password));
    if (!passwordOk)
      return res.status(401).json({ error: "Invalid username or password" });

    if (!user.is_verified) {
      return res
        .status(403)
        .json({ error: "Please verify your email first", email: user.email });
    }

    const match = await bcrypt.compare(password, user.password);
    if (!match) return res.status(401).json({ error: "Invalid credentials" });

    const token = jwt.sign(
      {
        id: user.id,
        jti: crypto.randomUUID(), // Ensures every token is completely unique
      },
      process.env.JWT_SECRET || "loanify-dev-secret",
      { expiresIn: "7d" },
    );

    await addToken(token);

    await prisma.session.create({
      data: {
        user_id: user.id,
        token: token,
      },
    });

    res.json({
      message: "Login successful",
      token,
      user: {
        id: user.id,
        email: user.email,
        full_name: user.full_name,
        is_admin: user.is_admin,
      },
    });
  } catch (err) {
    console.error("Login error:", err);
    res.status(500).json({ error: err.message });
  }
};

const logout = async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(" ")[1];

    if (token) {
      await removeToken(token);
      await prisma.session.deleteMany({
        where: { token },
      });
    }

    res.json({ message: "Logged out successfully" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) return res.status(404).json({ error: "User not found" });

    const otp = generateOtp();
    const reset_otp_expires = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    await prisma.user.update({
      where: { email },
      data: { reset_otp: otp, reset_otp_expires },
    });

    await sendOtp(email, otp);

    res.json({ message: "Password reset OTP sent to your email." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

const resetPassword = async (req, res) => {
  try {
    const { email, otp, new_password } = req.body;

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) return res.status(404).json({ error: "User not found" });
    if (user.reset_otp !== otp)
      return res.status(400).json({ error: "Invalid OTP" });
    if (new Date() > user.reset_otp_expires)
      return res.status(400).json({ error: "OTP has expired" });

    const hashed = await bcrypt.hash(new_password, 10);

    await prisma.user.update({
      where: { email },
      data: { password: hashed, reset_otp: null, reset_otp_expires: null },
    });

    res.json({ message: "Password reset successfully. You can now log in." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

const requestProfileOtp = async (req, res) => {
  try {
    const userId = req.user.id;
    const { email, phone_country_code, phone_number } = req.body;

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return res.status(404).json({ error: "User not found" });

    const otp = generateOtp();
    const otp_expires = new Date(Date.now() + 10 * 60 * 1000);

    await prisma.user.update({
      where: { id: userId },
      data: { otp, otp_expires },
    });

    const targetEmail = email || user.email;
    await sendOtp(targetEmail, otp);

    res.json({ message: "Verification code sent successfully." });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

const updateProfileWithOtp = async (req, res) => {
  try {
    const userId = req.user.id;
    const { full_name, email, phone_country_code, phone_number, otp_code } =
      req.body;

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return res.status(404).json({ error: "User not found" });

    const emailChanged = email && email !== user.email;
    const phoneChanged = phone_number && phone_number !== user.phone_number;

    if (emailChanged || phoneChanged) {
      if (!otp_code || user.otp !== otp_code) {
        return res.status(400).json({ error: "Invalid verification code" });
      }
      if (user.otp_expires && new Date() > user.otp_expires) {
        return res.status(400).json({ error: "Verification code has expired" });
      }
    }

    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: {
        first_name: full_name ? full_name.split(" ")[0] : user.first_name,
        last_name: full_name
          ? full_name.split(" ").slice(1).join(" ")
          : user.last_name,
        email: email || user.email,
        phone_country_code: phone_country_code || user.phone_country_code,
        phone_number: phone_number || user.phone_number,
        otp: null,
        otp_expires: null,
      },
    });

    res.json({ message: "Profile updated successfully", user: updatedUser });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

module.exports = {
  register,
  verifyOtp,
  resendOtp,
  login,
  logout,
  forgotPassword,
  resetPassword,
  requestProfileOtp,
  updateProfileWithOtp,
  getMe,
};
