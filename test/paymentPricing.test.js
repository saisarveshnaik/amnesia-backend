const test = require("node:test");
const assert = require("node:assert/strict");
const { resolvePaymentPricing } = require("../src/controllers/paymentController");

test("premium pricing requires at least three months and ignores a client amount", () => {
  assert.deepEqual(
    resolvePaymentPricing({
      product: "amnezia_premium",
      quantity: 3,
      amount: 1,
      currency: "EUR",
    }),
    {
      product: "amnezia_premium",
      quantity: 3,
      quantityUnit: "months",
      unitAmount: 4,
      amount: 12,
      currency: "USD",
    },
  );

  assert.throws(
    () => resolvePaymentPricing({ product: "amnezia_premium", quantity: 2 }),
    (error) => error.statusCode === 400 && /between 3 and 24/.test(error.message),
  );
});

test("business pricing requires at least four seats and derives the total", () => {
  assert.deepEqual(
    resolvePaymentPricing({
      product: "amnezia_business",
      seats: 4,
      months: 3,
      amount: 8,
    }),
    {
      product: "amnezia_business",
      quantity: 4,
      quantityUnit: "seats",
      unitAmount: 8,
      seats: 4,
      months: 3,
      amount: 96,
      currency: "USD",
    },
  );

  assert.throws(
    () => resolvePaymentPricing({ product: "amnezia_business", seats: 3, months: 3 }),
    (error) => error.statusCode === 400 && /between 4 and 100/.test(error.message),
  );

  assert.throws(
    () => resolvePaymentPricing({ product: "amnezia_business", seats: 4, months: 2 }),
    (error) => error.statusCode === 400 && /between 3 and 24/.test(error.message),
  );
});

test("pricing rejects fractional quantities and unsupported products", () => {
  assert.throws(
    () => resolvePaymentPricing({ product: "amnezia_business", seats: 4.5, months: 3 }),
    (error) => error.statusCode === 400 && /whole number/.test(error.message),
  );

  assert.throws(
    () => resolvePaymentPricing({ product: "amnezia_business", seats: 4, months: 3.5 }),
    (error) => error.statusCode === 400 && /whole number/.test(error.message),
  );

  assert.throws(
    () => resolvePaymentPricing({ product: "other", quantity: 4 }),
    (error) => error.statusCode === 400 && /Unsupported/.test(error.message),
  );
});
