const express = require('express');
const router = express.Router();
const User = require('../models/User');
const auth = require('../middleware/auth');

// Get current user's profile
router.get('/profile', auth, async (req, res) => {
  try {
    console.log('Fetching profile for user:', req.user.id);
    const user = await User.findById(req.user.id).select('-password -resetPasswordToken -resetPasswordExpire');
    
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    // Transform the data to match the frontend expectations
    const userData = {
      ...user.toObject(),
      medicalDetails: user.medicalDetails || {
        age: null,
        weight: null,
        dateOfBirth: null,
        medicalConditions: []
      }
    };

    res.json(userData);
  } catch (err) {
    console.error('Error in profile route:', err);
    res.status(500).json({ message: err.message });
  }
});

// The old open routes (list all users, read/update/delete any user by id) had no login check
// and exposed every account, including password hashes. Now a user can only touch their own record.
const selfOnly = (req, res, next) =>
  String(req.user._id) === req.params.id ? next() : res.status(403).json({ message: 'Forbidden' });

router.get('/:id', auth, selfOnly, async (req, res) => {
  const user = await User.findById(req.params.id).select('-password -resetPasswordToken -resetPasswordExpire');
  if (!user) return res.status(404).json({ message: 'User not found' });
  res.json(user);
});

// Update own profile (only safe fields)
router.patch('/:id', auth, selfOnly, async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ message: 'User not found' });
    const { name, medicalDetails } = req.body;
    if (typeof name === 'string' && name.trim()) user.name = name.trim();
    if (medicalDetails && typeof medicalDetails === 'object') {
      user.medicalDetails = { ...(user.medicalDetails?.toObject?.() || user.medicalDetails || {}), ...medicalDetails };
    }
    await user.save();
    const out = user.toObject();
    delete out.password; delete out.resetPasswordToken; delete out.resetPasswordExpire;
    res.json(out);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
});

// Delete own account
router.delete('/:id', auth, selfOnly, async (req, res) => {
  try {
    await User.deleteOne({ _id: req.params.id });
    res.json({ message: 'User deleted' });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
