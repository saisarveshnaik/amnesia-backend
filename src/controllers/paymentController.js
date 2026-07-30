const crypto = require("crypto");
const Payment = require("../models/Payment");
const User = require("../models/User");

const KIWIPAYMENT_API_URL = (process.env.KIWIPAYMENT_API_URL || "https://kiwipayment.com/api").replace(/\/$/, "");
const KIWIPAYMENT_CHECKOUT_URL = (process.env.KIWIPAYMENT_CHECKOUT_URL || "https://checkout.kiwipayment.com").replace(/\/$/, "");
const PREMIUM_UNIT_AMOUNT = Number(process.env.AMNEZIA_PREMIUM_AMOUNT || 4);
const BUSINESS_UNIT_AMOUNT = Number(process.env.AMNEZIA_BUSINESS_AMOUNT || 8);
const PREMIUM_CURRENCY = (process.env.AMNEZIA_PREMIUM_CURRENCY || "USD").toUpperCase();
const FREE_CURRENCY = (process.env.AMNEZIA_FREE_CURRENCY || "USD").toUpperCase();
const PAYMENT_PLANS = Object.freeze({
  amnezia_premium: Object.freeze({
    unitAmount: PREMIUM_UNIT_AMOUNT,
    quantityUnit: "months",
    minQuantity: 3,
    maxQuantity: 24,
  }),
  amnezia_business: Object.freeze({
    unitAmount: BUSINESS_UNIT_AMOUNT,
    quantityUnit: "seats",
    minQuantity: 4,
    maxQuantity: 100,
    minMonths: 3,
    maxMonths: 24,
  }),
});

const normalizeStatus = (status) => String(status || "pending").toLowerCase();

const safeJson = async (response) => {
  try {
    return await response.json();
  } catch {
    return null;
  }
};

const callKiwiApi = async ({ path, method, body, keyType = "secret" }) => {
  const secretKey = process.env.KIWIPAYMENT_SECRET_KEY;
  const publicKey = process.env.KIWIPAYMENT_PUBLIC_KEY;
  const selectedKey = keyType === "public" ? publicKey : secretKey;

  if (!selectedKey) {
    throw new Error(keyType === "public" ? "KIWIPAYMENT_PUBLIC_KEY is missing." : "KIWIPAYMENT_SECRET_KEY is missing.");
  }

  const response = await fetch(`${KIWIPAYMENT_API_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${selectedKey}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const data = await safeJson(response);

  if (!response.ok || !data || data.success === false) {
    const message = data && data.message ? data.message : `KiwiPayment API request failed with status ${response.status}`;
    const error = new Error(message);
    error.statusCode = response.status;
    throw error;
  }

  return data;
};

const buildReference = (product, userId) => `${product.replace(/[^a-z0-9]+/g, "-")}-${userId}-${Date.now()}`;

const normalizeWholeNumber = (value, label, minimum, maximum) => {
  const normalizedValue = Number(value);

  if (
    !Number.isInteger(normalizedValue)
    || normalizedValue < minimum
    || normalizedValue > maximum
  ) {
    const error = new Error(
      `${label} must be a whole number between ${minimum} and ${maximum}.`,
    );
    error.statusCode = 400;
    throw error;
  }

  return normalizedValue;
};

const resolvePaymentPricing = ({ product, quantity, seats, months }) => {
  const normalizedProduct = String(product || "amnezia_premium").trim().toLowerCase();
  const plan = PAYMENT_PLANS[normalizedProduct];

  if (!plan) {
    const error = new Error("Unsupported payment product.");
    error.statusCode = 400;
    throw error;
  }

  if (!Number.isFinite(plan.unitAmount) || plan.unitAmount <= 0) {
    throw new Error(`Payment pricing is misconfigured for ${normalizedProduct}.`);
  }

  if (normalizedProduct === "amnezia_business") {
    const normalizedSeats = normalizeWholeNumber(
      seats,
      "seats",
      plan.minQuantity,
      plan.maxQuantity,
    );
    const normalizedMonths = normalizeWholeNumber(
      months,
      "months",
      plan.minMonths,
      plan.maxMonths,
    );

    return {
      product: normalizedProduct,
      quantity: normalizedSeats,
      quantityUnit: plan.quantityUnit,
      unitAmount: plan.unitAmount,
      seats: normalizedSeats,
      months: normalizedMonths,
      amount: Number((plan.unitAmount * normalizedSeats * normalizedMonths).toFixed(2)),
      currency: PREMIUM_CURRENCY,
    };
  }

  const normalizedQuantity = normalizeWholeNumber(
    quantity,
    plan.quantityUnit,
    plan.minQuantity,
    plan.maxQuantity,
  );

  return {
    product: normalizedProduct,
    quantity: normalizedQuantity,
    quantityUnit: plan.quantityUnit,
    unitAmount: plan.unitAmount,
    amount: Number((plan.unitAmount * normalizedQuantity).toFixed(2)),
    currency: PREMIUM_CURRENCY,
  };
};

const generateVpnCode = () => {
  const randomToken = crypto.randomBytes(5).toString("hex").toUpperCase();
  const timeToken = Date.now().toString(36).toUpperCase();
  return `VPN-${timeToken}-${randomToken}`;
};

const storePaymentRecordFromStatus = async ({ transactionData, fallbackUserId }) => {
  const transactionId = transactionData?.transactionId;

  if (!transactionId) {
    throw new Error("transactionId is missing in payment status data.");
  }

  const normalizedStatus = normalizeStatus(transactionData.status);
  const existingPayment = await Payment.findOne({ transactionId });
  const userId = existingPayment?.userId || transactionData?.metadata?.userId || fallbackUserId;

  if (!userId) {
    throw new Error("Unable to resolve userId for payment storage.");
  }

  if (existingPayment) {
    existingPayment.userId = userId;
    existingPayment.status = normalizedStatus;
    existingPayment.amount = Number(transactionData.amount ?? existingPayment.amount ?? 0);
    existingPayment.currency = String(transactionData.currency || existingPayment.currency || PREMIUM_CURRENCY).toUpperCase();
    existingPayment.paymentMethod = transactionData.paymentMethod || existingPayment.paymentMethod;
    existingPayment.provider = transactionData.provider || existingPayment.provider;
    existingPayment.providerTransactionId = transactionData.providerTransactionId || existingPayment.providerTransactionId;
    existingPayment.reference = transactionData.reference || existingPayment.reference;
    existingPayment.customer = {
      name: transactionData.customer?.name || existingPayment.customer?.name || "",
      email: transactionData.customer?.email || existingPayment.customer?.email || "",
      phone: transactionData.customer?.phone || existingPayment.customer?.phone || "",
    };
    existingPayment.metadata = transactionData.metadata || existingPayment.metadata || {};
    existingPayment.rawStatusPayload = transactionData;
    await existingPayment.save();
    return existingPayment;
  }

  const payment = await Payment.create({
    userId,
    transactionId,
    status: normalizedStatus,
    amount: Number(transactionData.amount || 0),
    currency: String(transactionData.currency || PREMIUM_CURRENCY).toUpperCase(),
    paymentMethod: transactionData.paymentMethod || "",
    provider: transactionData.provider || "",
    providerTransactionId: transactionData.providerTransactionId || "",
    reference: transactionData.reference || "",
    customer: {
      name: transactionData.customer?.name || "",
      email: transactionData.customer?.email || "",
      phone: transactionData.customer?.phone || "",
    },
    metadata: transactionData.metadata || {},
    rawStatusPayload: transactionData,
    vpnCode: generateVpnCode(),
  });

  return payment;
};

const createPayment = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "Authenticated user not found.",
      });
    }

    const {
      amount,
      currency,
      product,
      quantity,
      quantityUnit,
      unitAmount,
      seats,
      months,
    } = resolvePaymentPricing(req.body);

    const reference = buildReference(product, user._id.toString());
    const clientBaseUrl = process.env.CLIENT_BASE_URL || "http://localhost:5173";
    const successUrl = `${clientBaseUrl}/premium-payment-success`;
    const failureUrl = `${clientBaseUrl}/premium-payment-failure`;
    const backendBaseUrl = process.env.BACKEND_BASE_URL || "http://localhost:5001";
    const webhookUrl = process.env.KIWIPAYMENT_WEBHOOK_URL || `${backendBaseUrl}/api/payments/webhook`;

    const paymentMetadata = {
      product,
      quantity,
      quantityUnit,
      unitAmount,
      ...(seats ? { seats, months } : {}),
      userId: user._id.toString(),
      source: "sunhill_frontend",
    };

    const kiwiResponse = await callKiwiApi({
      path: "/payments/initiate",
      method: "POST",
      body: {
        name: user.name,
        email: user.email,
        amount,
        currency,
        reference,
        successUrl,
        failureUrl,
        webhookUrl,
        metadata: paymentMetadata,
      },
    });

    const transactionId = kiwiResponse?.data?.transactionId;

    if (!transactionId) {
      return res.status(502).json({
        success: false,
        message: "KiwiPayment did not return a transactionId.",
      });
    }

    const publicKey = process.env.KIWIPAYMENT_PUBLIC_KEY;

    if (!publicKey) {
      return res.status(500).json({
        success: false,
        message: "KIWIPAYMENT_PUBLIC_KEY is missing.",
      });
    }

    const checkoutUrl = `${KIWIPAYMENT_CHECKOUT_URL}/payment-method?txnid=${encodeURIComponent(transactionId)}&publicKey=${encodeURIComponent(publicKey)}`;

    await storePaymentRecordFromStatus({
      transactionData: {
        transactionId,
        status: kiwiResponse?.data?.status || "pending",
        amount,
        currency,
        reference,
        customer: {
          name: user.name,
          email: user.email,
          phone: "",
        },
        metadata: paymentMetadata,
      },
      fallbackUserId: user._id.toString(),
    });

    return res.status(200).json({
      success: true,
      message: "Payment initiated successfully.",
      data: {
        transactionId,
        status: kiwiResponse?.data?.status || "pending",
        amount,
        currency,
        product,
        quantity,
        quantityUnit,
        unitAmount,
        ...(seats ? { seats, months } : {}),
        checkoutUrl,
      },
    });
  } catch (error) {
    console.error("createPayment error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to initiate payment.",
    });
  }
};

const getPaymentStatus = async (req, res) => {
  try {
    const { transactionId } = req.params;

    if (!transactionId) {
      return res.status(400).json({
        success: false,
        message: "transactionId is required.",
      });
    }

    const kiwiResponse = await callKiwiApi({
      path: `/payments/${encodeURIComponent(transactionId)}/status?sync=true`,
      method: "GET",
    });

    return res.status(200).json({
      success: true,
      message: "Payment status fetched successfully.",
      data: kiwiResponse.data,
    });
  } catch (error) {
    console.error("getPaymentStatus error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to fetch payment status.",
    });
  }
};

const storePayment = async (req, res) => {
  try {
    const { transactionId } = req.body;

    if (!transactionId) {
      return res.status(400).json({
        success: false,
        message: "transactionId is required.",
      });
    }

    const kiwiResponse = await callKiwiApi({
      path: `/payments/${encodeURIComponent(transactionId)}/status?sync=true`,
      method: "GET",
    });

    const paymentStatus = normalizeStatus(kiwiResponse?.data?.status);

    const payment = await storePaymentRecordFromStatus({
      transactionData: kiwiResponse.data,
      fallbackUserId: req.user.id,
    });

    if (paymentStatus !== "completed") {
      return res.status(400).json({
        success: false,
        message: `Payment is not completed. Current status: ${paymentStatus || "unknown"}`,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Payment stored successfully.",
      data: {
        transactionId: payment.transactionId,
        status: payment.status,
        amount: payment.amount,
        currency: payment.currency,
        vpnCode: payment.vpnCode,
      },
    });
  } catch (error) {
    console.error("storePayment error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to store payment.",
    });
  }
};

const createFreeSubscription = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "Authenticated user not found.",
      });
    }

    const existingFreePayment = await Payment.findOne({ userId: user._id, paymentMethod: "free" });

    if (existingFreePayment) {
      return res.status(200).json({
        success: true,
        message: "Free plan is already active for this account.",
        data: {
          transactionId: existingFreePayment.transactionId,
          status: existingFreePayment.status,
          amount: existingFreePayment.amount,
          currency: existingFreePayment.currency,
          vpnCode: existingFreePayment.vpnCode,
        },
      });
    }

    const transactionId = `amnezia-free-${user._id.toString()}-${Date.now()}`;

    const payment = await Payment.create({
      userId: user._id,
      transactionId,
      status: "completed",
      amount: 0,
      currency: FREE_CURRENCY,
      paymentMethod: "free",
      provider: "free",
      reference: transactionId,
      customer: {
        name: user.name,
        email: user.email,
        phone: "",
      },
      metadata: {
        product: "amnezia_free",
        userId: user._id.toString(),
        source: "amnesia_frontend",
      },
      vpnCode: generateVpnCode(),
    });

    return res.status(200).json({
      success: true,
      message: "Subscribed to the Free plan successfully.",
      data: {
        transactionId: payment.transactionId,
        status: payment.status,
        amount: payment.amount,
        currency: payment.currency,
        vpnCode: payment.vpnCode,
      },
    });
  } catch (error) {
    console.error("createFreeSubscription error:", error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to subscribe to the Free plan.",
    });
  }
};

const getFreeSubscriptionStatus = async (req, res) => {
  try {
    const existingFreePayment = await Payment.findOne({ userId: req.user.id, paymentMethod: "free" });

    return res.status(200).json({
      success: true,
      message: "Free plan status fetched successfully.",
      data: {
        subscribed: Boolean(existingFreePayment),
        vpnCode: existingFreePayment ? existingFreePayment.vpnCode : "",
      },
    });
  } catch (error) {
    console.error("getFreeSubscriptionStatus error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch Free plan status.",
    });
  }
};

const paymentWebhook = async (req, res) => {
  try {
    const eventType = req.headers["x-webhook-event"] || req.body?.event || "";
    const payloadData = req.body?.data;

    if (!payloadData?.transactionId) {
      return res.status(400).json({
        success: false,
        message: "Webhook payload missing transactionId.",
      });
    }

    await storePaymentRecordFromStatus({
      transactionData: payloadData,
      fallbackUserId: payloadData?.metadata?.userId,
    });

    return res.status(200).json({
      success: true,
      message: `Webhook processed for event ${String(eventType)}.`,
    });
  } catch (error) {
    console.error("paymentWebhook error:", error);
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to process webhook.",
    });
  }
};

module.exports = {
  createPayment,
  getPaymentStatus,
  storePayment,
  createFreeSubscription,
  getFreeSubscriptionStatus,
  paymentWebhook,
  resolvePaymentPricing,
};
