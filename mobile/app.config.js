// Adds settings to app.json that must not be committed. The Google Maps key for Android
// builds comes from the environment (an EAS secret or a local env var), never the repo:
//   $env:GOOGLE_MAPS_ANDROID_API_KEY = "<key>"; npx eas-cli@latest build -p android
// Expo Go does not need it.
module.exports = ({ config }) => {
  const key = process.env.GOOGLE_MAPS_ANDROID_API_KEY;
  if (!key) return config;
  return {
    ...config,
    plugins: [...(config.plugins ?? []), ["react-native-maps", { androidGoogleMapsApiKey: key }]],
  };
};
