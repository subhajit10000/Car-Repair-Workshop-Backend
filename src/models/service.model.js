import mongoose from "mongoose";

const serviceSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      unique: true,
    },

    category: {
      type: String,
      required: true,
      trim: true,
    },

    description: {
      type: String,
      required: true,
      trim: true,
    },

    icon: {
      type: String,
      default: "🔧",
      trim: true,
    },

    startingPrice: {
      type: Number,
      required: true,
      min: 0,
    },

    estimatedTime: {
      type: String,
      required: true,
      trim: true,
    },

    // Where this service is offered. Stored data uses either Workshop ObjectIds
    // (what the API writes) or workshop *names* (what hand-imported / seeded
    // data and the frontend's serviceWorkshopLink helper use). A strict
    // [ObjectId] schema silently DROPS the name strings when a document is
    // loaded, so the field is Mixed to keep both shapes intact.
    availableAt: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },

    includes: [
      {
        type: String,
        trim: true,
      },
    ],

    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);

const Service = mongoose.model("Service", serviceSchema);

export default Service;