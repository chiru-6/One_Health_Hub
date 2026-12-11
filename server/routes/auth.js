const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { sendMail, isConfigured: mailConfigured } = require('../services/mailer');

const clean = (v) => (typeof v === 'string' ? v.trim() : '');
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Case-insensitive exact match, so accounts created before emails were lower-cased still work.
const emailQuery = (email) => ({ email: new RegExp(`^${escapeRegex(email)}$`, 'i') });
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

const signToken = (user) =>
  jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });

const publicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  username: user.username,
});

const toNumberOrUndefined = (v) => {
  if (v === '' || v === null || v === undefined) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

// Register new user
router.post('/register', async (req, res) => {
  try {
    const name = clean(req.body.name);
    const email = clean(req.body.email).toLowerCase();
    const username = clean(req.body.username);
    const password = typeof req.body.password === 'string' ? req.body.password : '';

    if (!name || !email || !username || !password) {
      return res.status(400).json({ message: 'Name, email, username and password are required' });
    }
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      return res.status(400).json({ message: 'Please enter a valid email address' });
    }
    if (password.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters' });
    }

    if (await User.findOne(emailQuery(email))) {
      return res.status(400).json({ message: 'An account with this email already exists' });
    }
    if (await User.findOne({ username })) {
      return res.status(400).json({ message: 'That username is taken. Please pick another one' });
    }

    const md = req.body.medicalDetails || {};
    const conditions = Array.isArray(md.medicalConditions)
      ? md.medicalConditions.map((c) => clean(typeof c === 'string' ? c : c?.condition)).filter(Boolean)
      : [];

    const user = new User({
      name,
      email,
      username,
      password: await bcrypt.hash(password, 10),
      medicalDetails: {
        age: toNumberOrUndefined(md.age),
        weight: toNumberOrUndefined(md.weight),
        dateOfBirth: md.dateOfBirth ? new Date(md.dateOfBirth) : undefined,
        medicalConditions: conditions,
      },
    });
    await user.save();

    res.status(201).json({ token: signToken(user), user: publicUser(user) });
  } catch (err) {
    console.error('Register error:', err);
    if (err.code === 11000) {
      const field = Object.keys(err.keyPattern || err.keyValue || {})[0] || 'field';
      return res.status(400).json({ message: `An account with this ${field} already exists` });
    }
    if (err.name === 'ValidationError') {
      return res.status(400).json({ message: Object.values(err.errors).map((e) => e.message).join(', ') });
    }
    res.status(500).json({ message: 'Could not create the account. Please try again.' });
  }
});

// Login user
router.post('/login', async (req, res) => {
  try {
    const email = clean(req.body.email);
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password are required' });
    }

    const user = await User.findOne(emailQuery(email));
    if (!user || !user.password || !(await bcrypt.compare(password, user.password))) {
      return res.status(400).json({ message: 'Invalid email or password' });
    }

    res.json({ token: signToken(user), user: publicUser(user) });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ message: 'Login failed. Please try again.' });
  }
});

// Forgot password: emails a one-time link, valid for 1 hour.
router.post('/forgot-password', async (req, res) => {
  const email = clean(req.body.email);
  if (!email) return res.status(400).json({ message: 'Email is required' });
  if (!mailConfigured()) {
    console.error('forgot-password: BREVO_API_KEY / MAIL_FROM not set');
    return res.status(503).json({ message: 'Password reset email is not set up on this server yet.' });
  }

  // Same reply whether or not the account exists, so the form can't be used to find out who has an account.
  const generic = { message: 'If an account exists for that email, a reset link has been sent.' };
  try {
    const user = await User.findOne(emailQuery(email));
    if (!user) return res.json(generic);

    const rawToken = crypto.randomBytes(32).toString('hex');
    user.resetPasswordToken = hashToken(rawToken);
    user.resetPasswordExpire = new Date(Date.now() + 60 * 60 * 1000);
    await user.save();

    const base = (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    const link = `${base}/reset-password/${rawToken}`;

    await sendMail({
      to: user.email,
      subject: 'Reset your One Health Hub password',
      text: `Hi ${user.name || ''},\n\nUse this link to set a new password (valid for 1 hour):\n${link}\n\nIf you didn't ask for this, you can ignore this email.`,
      html: `<p>Hi ${user.name || ''},</p>
        <p>Click the button below to set a new password. The link is valid for 1 hour.</p>
        <p><a href="${link}" style="background:#2563eb;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Reset password</a></p>
        <p>Or paste this link into your browser:<br>${link}</p>
        <p>If you didn't ask for this, you can ignore this email.</p>`,
    });

    res.json(generic);
  } catch (err) {
    console.error('Forgot password error:', err);
    res.status(500).json({ message: 'Could not send the reset email. Please try again later.' });
  }
});

// Reset password using the emailed token
router.post('/reset-password/:token', async (req, res) => {
  try {
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (password.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters' });
    }

    const user = await User.findOne({
      resetPasswordToken: hashToken(req.params.token),
      resetPasswordExpire: { $gt: new Date() },
    });
    if (!user) {
      return res.status(400).json({ message: 'This reset link is invalid or has expired. Please request a new one.' });
    }

    user.password = await bcrypt.hash(password, 10);
    user.resetPasswordToken = undefined;
    user.resetPasswordExpire = undefined;
    await user.save();

    res.json({ message: 'Password reset successful' });
  } catch (err) {
    console.error('Reset password error:', err);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
