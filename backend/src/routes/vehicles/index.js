const express = require('express');
const router = express.Router();
const vehicleController = require('../../controllers/vehicles/vehicleController');
const { protect, authorize } = require('../../middleware/auth');
const { validateVehicle } = require('../../middleware/validation');

router.get('/categories', vehicleController.getVehicleCategories);
router.get('/admin', protect, authorize('admin'), vehicleController.adminListVehicles);
router.post('/admin', protect, authorize('admin'), vehicleController.adminRegisterVehicle);
router.put('/admin/:id', protect, authorize('admin'), vehicleController.adminUpdateVehicle);
router.delete('/admin/:id', protect, authorize('admin'), vehicleController.adminDeleteVehicle);
router.post('/', protect, authorize('driver'), validateVehicle, vehicleController.registerVehicle);
router.put('/my/:id', protect, authorize('driver'), validateVehicle, vehicleController.updateVehicle);
router.get('/my', protect, authorize('driver'), vehicleController.getMyVehicle);
router.put('/my', protect, authorize('driver'), validateVehicle, vehicleController.updateVehicle);
router.get('/:id', protect, vehicleController.getVehicleById);

module.exports = router;
