import multer from "multer";
import ApiError from "../utils/ApiError.js";

// Memory storage: files land in req.file.buffer, which we stream straight
// to Cloudinary (see config/cloudinary.js) instead of writing to disk.
const storage = multer.memoryStorage();

const imageFileFilter = (req, file, cb) => {
  if (!file.mimetype?.startsWith("image/")) {
    return cb(new ApiError(400, "Only image files are allowed."));
  }
  cb(null, true);
};

const uploadImage = multer({
  storage,
  fileFilter: imageFileFilter,
  // Vercel serverless functions reject request bodies over 4.5MB, so cap at 4MB.
  limits: { fileSize: 4 * 1024 * 1024 }, // 4MB
});

export default uploadImage;
