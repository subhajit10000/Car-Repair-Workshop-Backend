import mongoose from "mongoose";

// Feature: persisted service-advisor <-> customer conversation, scoped to a
// single appointment. Lets a customer see the full thread (including any
// images) in their "Community" page instead of only ever getting it by
// email — see controllers/stakeholder.controller.js.
const messageSchema = new mongoose.Schema(
  {
    appointment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Appointment",
      required: true,
      index: true,
    },

    workshop: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Workshop",
      required: true,
      index: true,
    },

    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    // Staff -> customer messages set this to the customer. Customer replies
    // leave it empty; the thread is always keyed by `appointment`.
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },

    senderRole: {
      type: String,
      // Chat is between the SERVICE_ADVISOR and the CUSTOMER only. The other roles
      // stay in the enum so older stored messages still load.
      enum: ["CUSTOMER", "SERVICE_ADVISOR", "MECHANIC", "WORKSHOP_MANAGER", "ADMIN"],
      default: "SERVICE_ADVISOR",
    },

    text: {
      type: String,
      trim: true,
      default: "",
    },

    image: {
      url: { type: String, default: "" },
      publicId: { type: String, default: "" },
    },

    // Read receipts, one per side of the advisor <-> customer chat.
    readByCustomer: { type: Boolean, default: false },
    readByStaff: { type: Boolean, default: false },
  },
  {
    timestamps: true,
  }
);

// NOTE: Mongoose 9 no longer passes a `next` callback to middleware — hooks
// must be (async) functions that throw. The old `function (next)` version
// threw "next is not a function" on every Message.create(), which is why
// no chat message could ever be saved.
messageSchema.pre("validate", function () {
  if (!this.text?.trim() && !this.image?.url) {
    throw new Error("A message needs either text or an image.");
  }
});

const Message = mongoose.model("Message", messageSchema);

export default Message;
