import express from "express";
import {
  getWhatsAppQr,
  getWhatsAppStatus,
  startWhatsAppHandler,
  stopWhatsAppHandler,
} from "../controllers/whatsappController.js";

const router = express.Router();

router.get("/status", getWhatsAppStatus);
router.get("/qr", getWhatsAppQr);
router.post("/start", startWhatsAppHandler);
router.post("/stop", stopWhatsAppHandler);

export default router;
