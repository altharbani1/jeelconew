// B-08: build-time public config comes from the Netlify environment,
// never from values committed to the repository.
const required = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY'];
const missing = required.filter(name => !process.env[name]);
if (missing.length) {
  console.error(`Missing build environment variables: ${missing.join(', ')}`);
  console.error('Set them in Netlify site environment variables (not in netlify.toml).');
  process.exit(1);
}
console.log('Build environment variables present.');
