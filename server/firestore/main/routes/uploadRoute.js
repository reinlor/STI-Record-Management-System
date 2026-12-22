// Import required modules
const express = require("express");
const multer = require("multer");
const path = require("path");
const { makeSecureUpload } = require("../../../middleware/secureUpload");

// Import controller functions for handling image logic
const {
  uploadImage,
  uploadImages,
  getAllImages,
  deleteImage,
} = require("../controller/uploadController.js");

// Create a new Express router instance
const router = express.Router();
const { requireGuidanceRole } = require("../../../middleware/rbac");
router.use(requireGuidanceRole);

// ==========================
// ROUTES
// ==========================

// ✅ GET all images from Firestore
// This must match the path used in your React frontend (e.g., axios.get("/upload2/getImages"))
router.get("/getImages", getAllImages);

// ==========================
// Upload Setup using multer
// ==========================

// Use multer to temporarily store uploaded files in the /uploads folder
const upload = makeSecureUpload({ storage: multer.diskStorage({ destination: path.join(__dirname, "../uploads"), filename: (_req, file, cb) => cb(null, `${Date.now()}-${Math.random().toString(16).slice(2)}${path.extname(file.originalname).toLowerCase()}`) }), maxFileBytes: 8 * 1024 * 1024, maxFiles: 3, maxTotalBytes: 24 * 1024 * 1024, allowedExtensions: ['.jpg', '.jpeg', '.png'] });

// ✅ POST image file to Cloudinary
// First uploads the file to the server using multer, then passes it to the Cloudinary uploader in the controller
router.post("/upload", upload("image", "single"), uploadImage);

// ✅ POST multiple images to Cloudinary (1-3 images)
router.post("/add-multiple", upload("images"), uploadImages);

// ✅ DELETE an image document from Firestore by document ID
// Called by passing the Firestore document ID as a URL parameter (e.g., /upload2/123456)
router.delete("/:id", deleteImage);

// Export the router to be used in index.js
module.exports = router;
