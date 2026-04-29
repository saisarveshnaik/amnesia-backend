const express = require("express");
const {
  createPayment,
  getPaymentStatus,
  storePayment,
  paymentWebhook,
} = require("../controllers/paymentController");
const { protect } = require("../middleware/authMiddleware");

const router = express.Router();

router.post("/create", protect, createPayment);
router.get("/status/:transactionId", protect, getPaymentStatus);
router.post("/store", protect, storePayment);
router.post("/webhook", paymentWebhook);

module.exports = router;
