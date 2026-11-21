import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";

/** JWT-based session check only — avoids bundling Prisma/bcrypt into Edge (see auth.ts). */
export async function middleware(req: NextRequest) {
  const token = await getToken({
    req,
    secret: process.env.AUTH_SECRET,
  });
  const isLoggedIn = !!token;

  const isLogin = req.nextUrl.pathname.startsWith("/login");
  const isRegister = req.nextUrl.pathname.startsWith("/register");

  if (!isLoggedIn && req.nextUrl.pathname.startsWith("/dashboard")) {
    return NextResponse.redirect(new URL("/login", req.nextUrl));
  }
  if (isLoggedIn && (isLogin || isRegister)) {
    return NextResponse.redirect(new URL("/dashboard", req.nextUrl));
  }

  const publicApi =
    req.nextUrl.pathname.startsWith("/api/auth") ||
    req.nextUrl.pathname === "/api/v1/health" ||
    req.nextUrl.pathname === "/api/v1/auth/register";
  if (!isLoggedIn && req.nextUrl.pathname.startsWith("/api/v1") && !publicApi) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*", "/login", "/register", "/api/v1/:path*"],
};
