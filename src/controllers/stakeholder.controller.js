import mongoose from "mongoose";
import logger from "../utils/logger.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import ApiError from "../utils/ApiError.js";
import sendResponse from "../helpers/response.js";
import Appointment from "../models/appointment.model.js";
import User from "../models/user.model.js";
import Workshop from "../models/workshop.model.js";
import Message from "../models/message.model.js";
import { uploadBufferToCloudinary } from "../config/cloudinary.js";
import { sendRepairPhotoEmail, sendAdvisorCustomerEmail } from "../config/mailer.js";
import { createRazorpayOrder, verifyRazorpaySignature } from "../config/razorpay.js";
import { buildInvoicePdf, generateInvoiceNumber } from "../utils/invoice.js";
import { sendInvoiceEmail } from "../config/mailer.js";

const getWorkshopAppointments = asyncHandler(async (req, res) => {
  if (!req.user.workshop) return sendResponse(res, 200, "Appointments fetched", []);
  const filter = { workshop: req.user.workshop };
  if (req.user.role === "MECHANIC") filter.assignedMechanic = req.user._id;
  const appointments = await Appointment.find(filter)
    .populate("user", "firstName lastName email phone")
    .populate("workshop", "name location")
    .populate("services", "name startingPrice estimatedTime")
    .populate("assignedMechanic", "firstName lastName email")
    .sort({ appointmentDate: 1, createdAt: -1 });

  // The service advisor's chat list also shows the last message and how many
  // customer messages are still unread for each repair.
  if (req.user.role === "SERVICE_ADVISOR") {
    const ids = appointments.map((a) => a._id);
    const [lasts, unreads] = await Promise.all([
      Message.aggregate([
        { $match: { appointment: { $in: ids } } },
        { $sort: { createdAt: -1 } },
        { $group: { _id: "$appointment", text: { $first: "$text" }, hasImage: { $first: { $gt: [{ $strLenCP: { $ifNull: ["$image.url", ""] } }, 0] } }, createdAt: { $first: "$createdAt" } } },
      ]),
      Message.aggregate([
        { $match: { appointment: { $in: ids }, senderRole: "CUSTOMER", readByStaff: false } },
        { $group: { _id: "$appointment", n: { $sum: 1 } } },
      ]),
    ]);
    const lastMap = new Map(lasts.map((l) => [String(l._id), l]));
    const unreadMap = new Map(unreads.map((u) => [String(u._id), u.n]));
    const withChat = appointments.map((a) => {
      const obj = a.toObject();
      const l = lastMap.get(String(a._id));
      obj.chat = {
        lastMessage: l ? { text: l.text, hasImage: l.hasImage, createdAt: l.createdAt } : null,
        unreadCount: unreadMap.get(String(a._id)) || 0,
      };
      return obj;
    });
    return sendResponse(res, 200, "Appointments fetched", withChat);
  }

  return sendResponse(res, 200, "Appointments fetched", appointments);
});

const assignMechanic = asyncHandler(async (req, res) => {
  const { mechanicId } = req.body;
  const appointment = await Appointment.findById(req.params.id);
  if (!appointment) throw new ApiError(404, "Appointment not found.");
  if (req.user.role !== "ADMIN" && appointment.workshop.toString() !== req.user.workshop?.toString()) {
    throw new ApiError(403, "You can only manage your workshop appointments.");
  }
  const mechanic = await User.findOne({ _id: mechanicId, role: "MECHANIC", workshop: appointment.workshop, isBlocked: false });
  if (!mechanic) throw new ApiError(404, "Mechanic not found in this workshop.");
  appointment.assignedMechanic = mechanic._id;
  await appointment.save();
  return sendResponse(res, 200, "Mechanic assigned", appointment);
});

const uploadRepairPhoto = asyncHandler(async (req, res) => {
  const { stage = "AFTER_REPAIR", caption = "" } = req.body;
  if (!["MID_REPAIR", "AFTER_REPAIR"].includes(stage)) throw new ApiError(400, "Invalid repair photo stage.");
  if (!req.file) throw new ApiError(400, "Please select an image.");

  const appointment = await Appointment.findById(req.params.id).populate("workshop", "name");
  if (!appointment) throw new ApiError(404, "Appointment not found.");
  if (req.user.role !== "MECHANIC") throw new ApiError(403, "Only mechanics can upload repair photos.");
  if (!appointment.assignedMechanic || appointment.assignedMechanic.toString() !== req.user._id.toString()) {
    throw new ApiError(403, "You are not assigned to this repair.");
  }

  const result = await uploadBufferToCloudinary(req.file.buffer, { folder: "car-detailing/repair-updates" });
  const photo = { url: result.secure_url, publicId: result.public_id, stage, caption };
  appointment.repairPhotos.push(photo);
  await appointment.save();

  const customer = await User.findById(appointment.user);
  if (customer?.email) {
    try {
      await sendRepairPhotoEmail({
        to: customer.email,
        name: customer.firstName,
        appointment,
        workshopName: appointment.workshop.name,
        photoUrl: result.secure_url,
        stage,
        caption,
      });
    } catch (error) {
      // Upload succeeds even when SMTP is temporarily unavailable.
    }
  }

  return sendResponse(res, 201, "Repair photo uploaded and emailed to customer", photo);
});

const sendAdvisorMessage = asyncHandler(async (req, res) => {
  const { subject, message } = req.body;
  if (!message?.trim()) throw new ApiError(400, "Message is required.");
  if (!req.user.workshop) throw new ApiError(400, "Service advisor is not assigned to a workshop.");

  const appointment = await Appointment.findById(req.params.id).populate("workshop", "name");
  if (!appointment) throw new ApiError(404, "Appointment not found.");
  if (appointment.workshop._id.toString() !== req.user.workshop.toString()) throw new ApiError(403, "Appointment is outside your workshop.");

  const customer = await User.findById(appointment.user);
  if (!customer) throw new ApiError(404, "Customer not found.");
  await sendAdvisorCustomerEmail({
    to: customer.email,
    name: customer.firstName,
    advisorName: `${req.user.firstName} ${req.user.lastName}`,
    workshopName: appointment.workshop.name,
    subject,
    message: message.trim(),
  });
  return sendResponse(res, 200, "Email sent to customer.");
});

// Chat between a customer and their repair's SERVICE_ADVISOR only. Text and
// photos only. Everything is stored as a Message keyed by appointment, so both
// sides see one shared thread. Mechanics / managers / admins are not part of it.
const canAccessThread = (user, appointment) => {
  const wsId = appointment.workshop?._id || appointment.workshop;
  if (user.role === "CUSTOMER") return appointment.user.toString() === user._id.toString();
  if (user.role === "SERVICE_ADVISOR") {
    return Boolean(user.workshop) && user.workshop.toString() === wsId.toString();
  }
  return false;
};

// Runs a best-effort side effect (an email) but never lets it hold up, or fail,
// the request. On Vercel a function is frozen once the response is sent, so we
// can't fire-and-forget; instead wait for it at most `ms`.
const bestEffort = (promise, ms = 4000) =>
  Promise.race([
    Promise.resolve(promise).catch(() => {}),
    new Promise((resolve) => setTimeout(resolve, ms)),
  ]);

const sendCustomerMessage = asyncHandler(async (req, res) => {
  // Express 5 leaves req.body undefined when nothing parsed it.
  const { text = "", subject = "" } = req.body || {};
  const trimmedText = typeof text === "string" ? text.trim() : "";

  if (!trimmedText && !req.file) {
    throw new ApiError(400, "Add a message or an image.");
  }

  const appointment = await Appointment.findById(req.params.id).populate("workshop", "name");
  if (!appointment) throw new ApiError(404, "Appointment not found.");
  if (!canAccessThread(req.user, appointment)) {
    throw new ApiError(403, "You are not part of this conversation.");
  }
  if (appointment.status === "CANCELLED") {
    throw new ApiError(400, "This appointment was cancelled, so the chat is closed.");
  }

  let image = { url: "", publicId: "" };
  if (req.file) {
    const result = await uploadBufferToCloudinary(req.file.buffer, {
      folder: "car-detailing/messages",
    });
    image = { url: result.secure_url, publicId: result.public_id };
  }

  const isCustomer = req.user.role === "CUSTOMER";
  const savedMessage = await Message.create({
    appointment: appointment._id,
    workshop: appointment.workshop._id,
    sender: req.user._id,
    senderRole: req.user.role,
    recipient: isCustomer ? null : appointment.user,
    text: trimmedText,
    image,
    // the sender has obviously "read" their own message
    readByCustomer: isCustomer,
    readByStaff: !isCustomer,
  });

  // Email the customer a heads-up for staff messages (best-effort).
  if (!isCustomer) {
    const customer = await User.findById(appointment.user);
    if (customer?.email) {
      await bestEffort(
        sendAdvisorCustomerEmail({
          to: customer.email,
          name: customer.firstName,
          advisorName: `${req.user.firstName} ${req.user.lastName}`,
          workshopName: appointment.workshop.name,
          subject: subject || "New message about your repair",
          message: trimmedText || "Sent you a photo — open the Chat tab to view it.",
          imageUrl: image.url || null,
        }),
      );
      // (A failed/slow email is ignored: the message is already saved and
      // visible in-app.)
    }
  }

  const populated = await savedMessage.populate("sender", "firstName lastName role profilePicture");
  return sendResponse(res, 201, "Message sent", populated);
});

const getConversation = asyncHandler(async (req, res) => {
  const appointment = await Appointment.findById(req.params.id);
  if (!appointment) throw new ApiError(404, "Appointment not found.");
  if (!canAccessThread(req.user, appointment)) {
    throw new ApiError(403, "You are not allowed to view this conversation.");
  }

  const messages = await Message.find({ appointment: appointment._id })
    .populate("sender", "firstName lastName role profilePicture")
    .sort({ createdAt: 1 });

  // Opening the thread marks the other side's messages as read.
  if (req.user.role === "CUSTOMER") {
    await Message.updateMany(
      { appointment: appointment._id, senderRole: { $ne: "CUSTOMER" }, readByCustomer: false },
      { $set: { readByCustomer: true } },
    );
  } else {
    await Message.updateMany(
      { appointment: appointment._id, senderRole: "CUSTOMER", readByStaff: false },
      { $set: { readByStaff: true } },
    );
  }

  return sendResponse(res, 200, "Conversation fetched", messages);
});

// Customer's chat list: one entry per appointment (so a customer can start the
// conversation themselves), newest activity first. Shape:
// [{ appointment: { _id, status, vehicle, workshop, services, appointmentDate },
//    lastMessage, unreadCount }]
const getMyConversations = asyncHandler(async (req, res) => {
  const myAppointments = await Appointment.find({ user: req.user._id })
    .populate("workshop", "name location image")
    .populate("services", "name")
    .sort({ createdAt: -1 });

  const rows = await Promise.all(
    myAppointments.map(async (appointment) => {
      const [lastMessage, unreadCount] = await Promise.all([
        Message.findOne({ appointment: appointment._id })
          .sort({ createdAt: -1 })
          .populate("sender", "firstName lastName role"),
        Message.countDocuments({
          appointment: appointment._id,
          senderRole: { $ne: "CUSTOMER" },
          readByCustomer: false,
        }),
      ]);
      // Cancelled repairs only stay in the list if there is history to read.
      if (appointment.status === "CANCELLED" && !lastMessage) return null;
      return {
        appointment: {
          _id: appointment._id,
          status: appointment.status,
          appointmentDate: appointment.appointmentDate,
          vehicle: appointment.vehicle,
          workshop: appointment.workshop,
          services: appointment.services,
        },
        lastMessage,
        unreadCount,
      };
    }),
  );

  const list = rows.filter(Boolean);
  list.sort((a, b) => {
    const ta = new Date(a.lastMessage?.createdAt || a.appointment.appointmentDate || 0);
    const tb = new Date(b.lastMessage?.createdAt || b.appointment.appointmentDate || 0);
    return tb - ta;
  });

  return sendResponse(res, 200, "Conversations fetched", list);
});

const createPaymentOrder = asyncHandler(async (req, res) => {
  const { stage = "ESTIMATE" } = req.body;
  if (!["ESTIMATE", "FINAL"].includes(stage)) {
    throw new ApiError(400, "stage must be ESTIMATE or FINAL.");
  }

  const appointment = await Appointment.findById(req.params.id);
  if (!appointment) throw new ApiError(404, "Appointment not found.");
  if (appointment.user.toString() !== req.user._id.toString()) {
    throw new ApiError(403, "You can only pay your own appointment.");
  }

  let amount;
  let payment;
  if (stage === "ESTIMATE") {
    if (appointment.status === "CANCELLED") throw new ApiError(400, "Cancelled appointments cannot be paid.");
    if (appointment.estimatePayment?.status === "PAID") {
      return sendResponse(res, 200, "Estimated amount is already paid.", {
        stage,
        alreadyPaid: true,
        payment: appointment.estimatePayment,
      });
    }
    amount = Number(appointment.estimatedCost || 0);
    payment = appointment.estimatePayment;
  } else {
    if (appointment.status !== "COMPLETED") {
      throw new ApiError(400, "Final payment is available only after the repair is completed.");
    }
    if (appointment.finalPayment?.status === "PAID") {
      // If the earlier invoice email failed, re-try it now.
      if (!appointment.invoiceEmailedAt) await tryEmailInvoice(appointment._id);
      return sendResponse(res, 200, "Final payment is already paid.", {
        stage,
        alreadyPaid: true,
        payment: appointment.finalPayment,
      });
    }

    const estimatedPaid = Number(appointment.estimatePayment?.amount || appointment.estimatedCost || 0);
    amount = Math.max(Number(appointment.finalCost || 0) - estimatedPaid, 0);
    payment = appointment.finalPayment;
  }

  if (amount <= 0) {
    payment.status = "PAID";
    payment.amount = 0;
    payment.method = "NO_BALANCE";
    payment.paidAt = new Date();
    if (stage === "FINAL") {
      appointment.payment = { status: "PAID", method: "NO_BALANCE", transactionId: null, paidAt: payment.paidAt };
    }
    await appointment.save();

    if (stage === "FINAL") {
      await tryEmailInvoice(appointment._id);
    }

    return sendResponse(res, 200, "No payment is due for this stage.", {
      stage,
      alreadyPaid: true,
      payment,
    });
  }

  const order = await createRazorpayOrder({
    amount: amount * 100,
    receipt: `cd_${appointment._id}_${stage.toLowerCase()}_${Date.now()}`,
    notes: {
      appointmentId: appointment._id.toString(),
      paymentStage: stage,
    },
  });

  payment.amount = amount;
  payment.orderId = order.id;
  payment.status = "PENDING";
  await appointment.save();

  return sendResponse(res, 201, "Razorpay order created", {
    stage,
    amount,
    currency: "INR",
    orderId: order.id,
    keyId: order.key_id,
    appointmentId: appointment._id,
  });
});

const generateAndEmailInvoice = async (appointmentIdOrDocument) => {
  // NOTE: a Mongoose ObjectId exposes an `_id` getter that returns itself, so
  // the old `typeof x === "object" && x._id` check treated a bare id as a
  // document, crashed on `appointment.save`, and (because the caller swallowed
  // the error) the invoice email was silently never sent. Detect a real
  // document explicitly instead.
  const isDocument = appointmentIdOrDocument instanceof mongoose.Document;
  const appointment = isDocument
    ? appointmentIdOrDocument
    : await Appointment.findById(appointmentIdOrDocument)
        .populate("workshop", "name location")
        .populate("services", "name category startingPrice estimatedTime icon");

  if (!appointment) throw new Error("Appointment not found for invoice generation.");
  if (appointment.invoiceEmailedAt) return false; // already delivered

  if (!appointment.invoiceNumber) {
    appointment.invoiceNumber = generateInvoiceNumber(appointment);
    appointment.invoiceGeneratedAt = new Date();
    await appointment.save();
  }

  const customer = await User.findById(appointment.user);
  if (!customer) return;

  const populated =
    appointment.workshop?.name
      ? appointment
      : await Appointment.findById(appointment._id)
          .populate("workshop", "name location")
          .populate("services", "name category startingPrice estimatedTime icon");

  const invoiceBuffer = await buildInvoicePdf({
    appointment: populated,
    user: customer,
    workshop: populated.workshop,
    services: populated.services,
  });

  await sendInvoiceEmail({
    to: customer.email,
    name: customer.firstName,
    appointment: populated,
    workshopName: populated.workshop.name,
    serviceNames: populated.services.map((s) => s.name),
    attachmentBuffer: invoiceBuffer,
  });

  populated.invoiceEmailedAt = new Date();
  await populated.save();
  return true;
};

// Fire-and-forget wrapper used right after the final payment is settled: the
// payment must never fail because of SMTP, but a failure is now logged instead
// of vanishing, and invoiceEmailedAt stays empty so it is retried later.
const tryEmailInvoice = async (appointmentOrId) => {
  try {
    await generateAndEmailInvoice(appointmentOrId);
  } catch (error) {
    logger.error(`Invoice email failed for appointment ${appointmentOrId?._id || appointmentOrId}: ${error.message}`);
  }
};

const verifyPayment = asyncHandler(async (req, res) => {
  const {
    stage = "ESTIMATE",
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
  } = req.body;

  if (!["ESTIMATE", "FINAL"].includes(stage)) {
    throw new ApiError(400, "stage must be ESTIMATE or FINAL.");
  }
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    throw new ApiError(400, "Razorpay payment verification details are required.");
  }

  const appointment = await Appointment.findById(req.params.id);
  if (!appointment) throw new ApiError(404, "Appointment not found.");
  if (appointment.user.toString() !== req.user._id.toString()) {
    throw new ApiError(403, "You can only pay your own appointment.");
  }

  const payment = stage === "ESTIMATE"
    ? appointment.estimatePayment
    : appointment.finalPayment;

  if (payment?.orderId !== razorpay_order_id) {
    throw new ApiError(400, "This Razorpay order does not belong to this payment.");
  }

  let valid = false;
  try {
    valid = verifyRazorpaySignature({
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
    });
  } catch (error) {
    throw new ApiError(500, error.message);
  }

  if (!valid) {
    payment.status = "FAILED";
    await appointment.save();
    throw new ApiError(400, "Invalid Razorpay payment signature.");
  }

  payment.status = "PAID";
  payment.paymentId = razorpay_payment_id;
  payment.signature = razorpay_signature;
  payment.method = "RAZORPAY_TEST";
  payment.paidAt = new Date();

  if (stage === "FINAL") {
    appointment.payment = {
      status: "PAID",
      method: "RAZORPAY_TEST",
      transactionId: razorpay_payment_id,
      paidAt: payment.paidAt,
    };
  }

  await appointment.save();

  if (stage === "FINAL") {
    // Payment is already verified; never fail it because of email trouble.
    await tryEmailInvoice(appointment._id);
  }

  return sendResponse(res, 200, "Payment verified successfully", {
    stage,
    payment,
    invoiceGenerated: stage === "FINAL",
  });
});

const submitFeedback = asyncHandler(async (req, res) => {
  const { rating, comment = "" } = req.body;
  const numericRating = Number(rating);
  if (!Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) throw new ApiError(400, "Rating must be an integer from 1 to 5.");
  const appointment = await Appointment.findById(req.params.id);
  if (!appointment) throw new ApiError(404, "Appointment not found.");
  if (appointment.user.toString() !== req.user._id.toString()) throw new ApiError(403, "You can only review your own repair.");
  if (appointment.status !== "COMPLETED") throw new ApiError(400, "Feedback is available after the repair is completed.");
  if (appointment.feedback?.rating) throw new ApiError(409, "Feedback has already been submitted for this repair.");

  appointment.feedback = { rating: numericRating, comment: comment.trim(), submittedAt: new Date() };
  await appointment.save();

  const stats = await Appointment.aggregate([
    { $match: { workshop: appointment.workshop, "feedback.rating": { $ne: null } } },
    { $group: { _id: "$workshop", avg: { $avg: "$feedback.rating" }, count: { $sum: 1 } } },
  ]);
  const stat = stats[0];
  if (stat) await Workshop.findByIdAndUpdate(appointment.workshop, { rating: Math.round(stat.avg * 10) / 10, reviews: stat.count });

  return sendResponse(res, 201, "Feedback submitted", appointment.feedback);
});

export {
  generateAndEmailInvoice,
  tryEmailInvoice,
  getWorkshopAppointments,
  assignMechanic,
  uploadRepairPhoto,
  sendAdvisorMessage,
  sendCustomerMessage,
  getConversation,
  getMyConversations,
  createPaymentOrder,
  verifyPayment,
  submitFeedback,
};
