// Connection details for the ArkMate Supabase project (accounts, custom map locations, servers).
// Both values are meant to be public: they let the page talk to Supabase, and the database's
// row level security rules (supabase/setup.sql) decide what each person can see and change.
// Leave them empty to run the site without accounts (the log-in button is hidden).
// Never put the "service_role" / secret key here.
window.ARKMATE_CONFIG = {
  supabaseUrl: 'https://qvjffdidjnwoeslrytqz.supabase.co',
  supabaseKey: 'sb_publishable_iHNgAHe9tlXlcE1dy2AoXw_3_P6Sk3C',   // the "publishable" key
};
