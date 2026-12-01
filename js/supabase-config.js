// =============================================================================
// Cr1mnsx PS5 — Supabase Configuration
// To connect your real cloud database, insert your project URL and anon public key below.
// See SUPABASE_SETUP.md for quick setup instructions.
// =============================================================================

export const SUPABASE_CONFIG = {
  // Example: "https://your-project-id.supabase.co"
  url: "",

  // Example: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
  anonKey: "",

  // Salted PBKDF2-SHA256 Owner Authentication verifier (zero plaintext password in source)
  ownerAuthSalt: "797294f1cdfe78c87dee352ddd1e27ed",
  ownerAuthHash: "2c147197163b45d4c6605989d02d5da109d5f33d6b6b7684bcf292b9e4906f91",

  // Storage bucket name for uploaded profile avatars
  storageBucket: "avatars"
};
