const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { defineSecret } = require("firebase-functions/params");
const { initializeApp } = require("firebase-admin/app");
const { getDatabase } = require("firebase-admin/database");
const logger = require("firebase-functions/logger");

initializeApp();

const WA_TOKEN = defineSecret("WA_TOKEN");
const WA_PHONE_NUMBER_ID = defineSecret("WA_PHONE_NUMBER_ID");
const WA_TEMPLATE_NAME = defineSecret("WA_TEMPLATE_NAME");
const WA_TEMPLATE_LANG = defineSecret("WA_TEMPLATE_LANG");
const TWILIO_ACCOUNT_SID = defineSecret("TWILIO_ACCOUNT_SID");
const TWILIO_AUTH_TOKEN = defineSecret("TWILIO_AUTH_TOKEN");
const TWILIO_FROM = defineSecret("TWILIO_FROM");

const db = getDatabase();
const REGION = "asia-south1";

function requireAuth(request) {
  if (!request.auth) throw new HttpsError("unauthenticated", "Please sign in.");
  return request.auth.uid;
}
function validAmount(n) {
  return Number.isFinite(n) && n >= 0 && Number.isSafeInteger(Math.round(n * 100));
}
function phoneOK(p) {
  return /^\+[1-9]\d{7,14}$/.test(String(p || ""));
}
function money2(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }

/* Atomic stock decrement + bill creation. The entire shop node is transacted
   to prevent two tills selling the same last item simultaneously. */
exports.createBill = onCall({ region: REGION }, async request => {
  const uid = requireAuth(request);
  const { customerId = null, items, discount = 0, paid = 0 } = request.data || {};
  if (!Array.isArray(items) || !items.length || items.length > 100)
    throw new HttpsError("invalid-argument", "Add between 1 and 100 items.");
  if (!validAmount(Number(discount)) || !validAmount(Number(paid)))
    throw new HttpsError("invalid-argument", "Invalid discount or payment.");

  const shopRef = db.ref(`shops/${uid}`);
  const billId = db.ref(`shops/${uid}/bills`).push().key;
  let createdBill = null;

  const result = await shopRef.transaction(shop => {
    if (!shop) return;
    shop.products ||= {};
    shop.customers ||= {};
    shop.bills ||= {};
    shop.payments ||= {};

    const normalized = [];
    let subtotal = 0;
    const quantities = {};

    for (const line of items) {
      const productId = String(line.productId || "");
      const qty = Number(line.qty);
      if (!productId || !Number.isFinite(qty) || qty <= 0 || qty > 100000) return;
      quantities[productId] = (quantities[productId] || 0) + qty;
    }

    for (const [productId, qty] of Object.entries(quantities)) {
      const product = shop.products[productId];
      if (!product || Number(product.stock) < qty) return;
      const price = Number(product.sellPrice);
      if (!Number.isFinite(price) || price < 0) return;
      normalized.push({
        productId, name: String(product.name || "Item"),
        unit: String(product.unit || "pcs"),
        qty, price, buyPrice: Number(product.buyPrice || 0)
      });
      subtotal += price * qty;
    }

    const discountValue = money2(Number(discount));
    const total = money2(subtotal - discountValue);
    const paidValue = money2(Number(paid));
    if (discountValue > subtotal || paidValue > total) return;
    if (customerId && !shop.customers[customerId]) return;
    if (!customerId && paidValue < total) return;

    normalized.forEach(item => {
      shop.products[item.productId].stock =
        Number(shop.products[item.productId].stock) - item.qty;
    });

    const customer = customerId ? shop.customers[customerId] : null;
    const now = Date.now();
    const billNo = String(now).slice(-8);
    createdBill = {
      billNo, customerId,
      customerName: customer ? String(customer.name || "") : "Walk-in",
      customerPhone: customer ? String(customer.phone || "") : "",
      items: normalized,
      subtotal: money2(subtotal), discount: discountValue,
      total, paid: paidValue, pending: money2(total - paidValue),
      createdAt: now, reminderStartAt: now + 5 * 24 * 60 * 60 * 1000,
      reminderLog: {}, status: paidValue >= total ? "paid" : "pending"
    };
    shop.bills[billId] = createdBill;
    if (paidValue > 0) {
      const paymentId = db.ref().push().key;
      shop.payments[paymentId] = {
        billId, customerId, amount: paidValue, mode: "recorded-at-billing", createdAt: now
      };
    }
    return shop;
  }, undefined, false);

  if (!result.committed) throw new HttpsError("failed-precondition", "Bill could not be created. Check stock, customer and payment values.");
  return { billId, billNo: createdBill.billNo };
});

exports.settlePayment = onCall({ region: REGION }, async request => {
  const uid = requireAuth(request);
  const { billId, amount, mode = "cash" } = request.data || {};
  const value = Number(amount);
  if (!billId || !validAmount(value) || value <= 0)
    throw new HttpsError("invalid-argument", "Invalid payment details.");

  const shopRef = db.ref(`shops/${uid}`);
  const paymentId = db.ref(`shops/${uid}/payments`).push().key;
  let applied = false;

  const result = await shopRef.transaction(shop => {
    if (!shop || !shop.bills || !shop.bills[billId]) return;
    const bill = shop.bills[billId];
    if (value > Number(bill.pending || 0)) return;
    bill.paid = money2(Number(bill.paid || 0) + value);
    bill.pending = money2(Number(bill.total) - bill.paid);
    if (bill.pending < 0.01) { bill.pending = 0; bill.status = "paid"; }
    else bill.status = "pending";
    shop.payments ||= {};
    shop.payments[paymentId] = {
      billId, customerId: bill.customerId || null, amount: value,
      mode: String(mode).slice(0, 30), createdAt: Date.now()
    };
    applied = true;
    return shop;
  }, undefined, false);

  if (!result.committed || !applied)
    throw new HttpsError("failed-precondition", "Payment exceeds the pending amount or bill was not found.");
  return { success: true };
});

async function sendWhatsApp({ to, name, billNo, balance }) {
  const token = WA_TOKEN.value();
  const phoneNumberId = WA_PHONE_NUMBER_ID.value();
  const templateName = WA_TEMPLATE_NAME.value();
  const language = WA_TEMPLATE_LANG.value() || "en";
  if (!token || !phoneNumberId || !templateName) throw new Error("WhatsApp secrets are not configured.");

  const response = await fetch(`https://graph.facebook.com/v27.0/${phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp", recipient_type: "individual",
      to: to.replace("+", ""), type: "template",
      template: {
        name: templateName,
        language: { code: language },
        components: [{
          type: "body",
          parameters: [
            { type: "text", text: String(name).slice(0, 60) },
            { type: "text", text: String(billNo).slice(0, 30) },
            { type: "text", text: `₹${Number(balance).toFixed(2)}` }
          ]
        }]
      }
    })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`WhatsApp API ${response.status}: ${JSON.stringify(data)}`);
  return data;
}

async function sendSms({ to, name, billNo, balance }) {
  const twilio = require("twilio")(
    TWILIO_ACCOUNT_SID.value(), TWILIO_AUTH_TOKEN.value()
  );
  return twilio.messages.create({
    from: TWILIO_FROM.value(),
    to,
    body: `Kirana Shop: Hello ${name}, bill ${billNo} has an outstanding balance of ₹${Number(balance).toFixed(2)}. Please pay at your convenience. Thank you.`
  });
}

exports.dailyPaymentReminders = onSchedule({
  schedule: "0 9 * * *",
  timeZone: "Asia/Kolkata",
  region: REGION,
  secrets: [
    WA_TOKEN, WA_PHONE_NUMBER_ID, WA_TEMPLATE_NAME, WA_TEMPLATE_LANG,
    TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM
  ]
}, async () => {
  const root = await db.ref("shops").get();
  if (!root.exists()) return;
  const now = Date.now();
  const dayKey = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

  for (const [uid, shop] of Object.entries(root.val() || {})) {
    const bills = shop.bills || {};
    const customers = shop.customers || {};

    for (const [billId, bill] of Object.entries(bills)) {
      if (Number(bill.pending || 0) <= 0 || !bill.customerId) continue;
      const customer = customers[bill.customerId];
      if (!customer || !phoneOK(customer.phone)) continue;
      const dueAt = Number(bill.reminderStartAt || (bill.createdAt + 5 * 86400000));
      if (now < dueAt) continue;

      for (const channel of ["whatsapp", "sms"]) {
        const consentField = channel === "whatsapp" ? "whatsappConsent" : "smsConsent";
        if (customer[consentField] !== true) continue;

        const logRef = db.ref(`shops/${uid}/bills/${billId}/reminderLog/${channel}/${dayKey}`);
        const alreadySent = await logRef.get();
        if (alreadySent.exists()) continue;

        // Reserve the day/channel before sending to prevent overlapping scheduler runs.
        const reservation = await logRef.transaction(current => {
          if (current) return; // Abort if this channel/day was already attempted.
          return { status: "sending", attemptedAt: now };
        });
        if (!reservation.committed) continue;

        try {
          let providerResult;
          const args = {
            to: customer.phone, name: customer.name || "Customer",
            billNo: bill.billNo || billId, balance: Number(bill.pending)
          };
          if (channel === "whatsapp") providerResult = await sendWhatsApp(args);
          else providerResult = await sendSms(args);

          await logRef.set({
            status: "sent", sentAt: Date.now(),
            providerId: providerResult?.messages?.[0]?.id || providerResult?.sid || null
          });
        } catch (error) {
          logger.error(`Reminder failed: ${uid}/${billId}/${channel}`, error);
          await logRef.set({
            status: "failed", attemptedAt: Date.now(),
            error: String(error.message || error).slice(0, 500)
          });
        }
      }
    }
  }
});
