const express = require('express');
const router = express.Router();
const vehicleController = require('../../controllers/vehicles/vehicleController');
const { protect, authorize } = require('../../middleware/auth');
const { validateVehicle } = require('../../middleware/validation');

router.get('/categories', vehicleController.getVehicleCategories);
router.get('/admin', protect, authorize('admin'), vehicleController.adminListVehicles);
router.get('/admin/assignments', protect, authorize('admin'), vehicleController.adminListVehicleAssignments);
router.post('/admin', protect, authorize('admin'), vehicleController.adminRegisterVehicle);
router.put('/admin/assignments/:assignmentId', protect, authorize('admin'), vehicleController.reviewVehicleAssignment);
router.put('/admin/:id/owner-verification', protect, authorize('admin'), vehicleController.reviewVehicleOwner);
router.put('/admin/:id', protect, authorize('admin'), vehicleController.adminUpdateVehicle);
router.delete('/admin/:id', protect, authorize('admin'), vehicleController.adminDeleteVehicle);
router.post('/', protect, authorize('driver'), validateVehicle, vehicleController.registerVehicle);
router.post('/my/assignments', protect, authorize('driver'), vehicleController.requestVehicleAssignment);
router.get('/my/assignments', protect, authorize('driver'), vehicleController.getMyVehicleAssignments);
router.put('/my/:id', protect, authorize('driver'), validateVehicle, vehicleController.updateVehicle);
router.get('/my', protect, authorize('driver'), vehicleController.getMyVehicle);
router.put('/my', protect, authorize('driver'), validateVehicle, vehicleController.updateVehicle);
router.get('/:id', protect, vehicleController.getVehicleById);

module.exports = router;
