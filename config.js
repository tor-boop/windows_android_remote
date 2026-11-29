// Supabase-yhteys. Nämä arvot ovat julkisia (publishable/anon key) – suojaus
// hoidetaan kirjautumisella ja tietokannan RLS-säännöillä, ei salaamalla avainta.
window.TB_CONFIG = {
  SUPABASE_URL: "https://YOUR-PROJECT.supabase.co",
  SUPABASE_KEY: "YOUR-PUBLISHABLE-OR-ANON-KEY",
  BUCKET: "projects",
};
