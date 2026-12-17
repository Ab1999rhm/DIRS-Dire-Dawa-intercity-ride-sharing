const User = require('../models/User');
const logger = require('../config/logger');
const { createNotification } = require('./notificationService');

const notifyAdmins = async ({ type, title, message, data = {} }) => {
  try {
    const admins = await User.find({ role: 'admin' }).select('_id').lean();
    await Promise.all(admins.map(admin => createNotification(
      admin._id,
      type,
      title,
      message,
      data,
      'in_app'
    )));
  } catch (error) {
    logger.warn('Failed to create admin notifications', { type, error: error.message });
  }
};

module.exports = notifyAdmins;
