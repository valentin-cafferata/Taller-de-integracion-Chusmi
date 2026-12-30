import express from "express";
import {
  getStatus,
  googleCallback,
  login,
  logout,
  me,
  register,
  startGoogleAuth,
  updateProfile,
} from "../controllers/authController.js";
import { requireAuth } from "../middleware/authMiddleware.js";

const router = express.Router();

router.get("/status", getStatus);
router.post("/register", register);
router.post("/login", login);
router.post("/logout", logout);
router.get("/google", startGoogleAuth);
router.get("/google/callback", googleCallback);
router.get("/me", requireAuth, me);
router.put("/profile", requireAuth, updateProfile);

export default router;
