import NextAuth, { type NextAuthConfig } from "next-auth";
import Spotify from "next-auth/providers/spotify";
import { refreshAccessToken } from "@/lib/token-refresh";

const SCOPES = [
  "user-read-email",
  "playlist-read-private",
  "playlist-read-collaborative",
  "playlist-modify-public",
  "playlist-modify-private",
  "user-library-read",
].join(" ");

declare module "next-auth" {
  interface Session {
    accessToken?: string;
    error?: "RefreshTokenError";
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    access_token?: string;
    refresh_token?: string;
    expires_at?: number;
    error?: "RefreshTokenError";
  }
}

export const authConfig: NextAuthConfig = {
  basePath: "/api/auth",
  providers: [
    Spotify({
      authorization: {
        url: "https://accounts.spotify.com/authorize",
        params: { scope: SCOPES },
      },
    }),
  ],
  // Auth.js errors land on the home page as ?error=... so they show up in the UI
  pages: { signIn: "/", error: "/" },
  callbacks: {
    async jwt({ token, account }) {
      if (account) {
        return {
          ...token,
          access_token: account.access_token,
          refresh_token: account.refresh_token,
          expires_at: account.expires_at,
        };
      }

      // 60s margin so the token doesn't expire mid-request
      if (token.expires_at && Date.now() < (token.expires_at - 60) * 1000) {
        return token;
      }

      // logs only an error code on failure (lib/token-refresh.ts)
      return refreshAccessToken(token, {
        clientId: process.env.AUTH_SPOTIFY_ID,
        clientSecret: process.env.AUTH_SPOTIFY_SECRET,
      });
    },
    async session({ session, token }) {
      session.accessToken = token.access_token;
      session.error = token.error;
      return session;
    },
  },
};

export const { auth, signIn, signOut } = NextAuth(authConfig);
