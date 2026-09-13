import type { Request, Response, NextFunction } from "express";
import bcrypt from "bcryptjs";
import { pool } from "./db.js";

export type TeamUser = {
  id: number;
  email: string;
  password_hash: string;
  role: "admin" | "member";
  created_at: string;
};

export async function hashPassword(password: string) {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string) {
  return bcrypt.compare(password, hash);
}

export async function countUsers(): Promise<number> {
  const res = await pool.query("SELECT COUNT(*)::int AS count FROM team_users");
  return res.rows[0].count;
}

export async function findUserByEmail(email: string): Promise<TeamUser | null> {
  const res = await pool.query("SELECT * FROM team_users WHERE email = $1", [
    email.toLowerCase().trim(),
  ]);
  return res.rows[0] ?? null;
}

export async function findUserById(id: number): Promise<TeamUser | null> {
  const res = await pool.query("SELECT * FROM team_users WHERE id = $1", [id]);
  return res.rows[0] ?? null;
}

export async function listUsers(): Promise<Omit<TeamUser, "password_hash">[]> {
  const res = await pool.query(
    "SELECT id, email, role, created_at FROM team_users ORDER BY created_at ASC"
  );
  return res.rows;
}

export async function createUser(
  email: string,
  password: string,
  role: "admin" | "member"
) {
  const passwordHash = await hashPassword(password);
  const res = await pool.query(
    "INSERT INTO team_users (email, password_hash, role) VALUES ($1, $2, $3) RETURNING id, email, role, created_at",
    [email.toLowerCase().trim(), passwordHash, role]
  );
  return res.rows[0];
}

export async function deleteUser(id: number) {
  await pool.query("DELETE FROM team_users WHERE id = $1", [id]);
}

// --- Session helpers (cookie-session stores a plain object, no server-side store needed) ---

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const session = (req as any).session;
  if (!session?.userId) {
    res.redirect("/login");
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const session = (req as any).session;
  if (session?.role !== "admin") {
    res.status(403).send("Admins only.");
    return;
  }
  next();
}

export function generateTempPassword() {
  return Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
}
