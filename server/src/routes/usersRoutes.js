import express from "express";
import { requireAdmin } from "../middleware/authMiddleware.js";
import {
  create,
  listUsers,
  update,
} from "../controllers/usersController.js";

const router = express.Router();

router.use(requireAdmin);

router.get("/", listUsers);
router.post("/", create);
router.put("/:id", update);

export default router;
