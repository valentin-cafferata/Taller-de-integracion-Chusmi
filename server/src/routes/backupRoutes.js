import express from "express";
import { requireAdmin } from "../middleware/authMiddleware.js";
import {
  create,
  download,
  inspect,
  list,
  restore,
} from "../controllers/backupController.js";

const router = express.Router();

// Configuración → Backups solo para administradores.
router.use(requireAdmin);

const uploadZip = express.raw({
  type: [
    "application/zip",
    "application/x-zip-compressed",
    "application/octet-stream",
  ],
  limit: "200mb",
});

router.get("/", list);
router.post("/", create);
router.post("/inspect", uploadZip, inspect);
router.post("/restore", uploadZip, restore);
router.get("/:id/download", download);

router.use((error, req, res, next) => {
  if (error?.type === "entity.too.large") {
    return res.status(413).json({
      ok: false,
      error: "El archivo ZIP supera el tamaño máximo permitido (200 MB).",
    });
  }
  if (error) {
    return res.status(400).json({
      ok: false,
      error: error?.message || "No se pudo leer el archivo subido.",
    });
  }
  return next();
});

export default router;
