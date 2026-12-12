import type { CapacitorConfig } from '@capacitor/cli';

// Native iPhone app wrapper. Built in the cloud (see .github/workflows/ios.yml) and
// installed with a free Apple ID via SideStore or Sideloadly — see SIDELOAD.md.
const config: CapacitorConfig = {
  appId: 'app.corner.boxingcoach',
  appName: 'Corner',
  webDir: 'dist',
  backgroundColor: '#08080a',
  ios: {
    // The app scrolls inside its own panels; switching off the outer web view's scrolling
    // removes the rubber-band bounce that gives web apps away.
    scrollEnabled: false,
    contentInset: 'never',
    backgroundColor: '#08080a',
    limitsNavigationsToAppBoundDomains: false,
  },
  plugins: {
    SplashScreen: { launchAutoHide: false, backgroundColor: '#08080a', showSpinner: false, launchFadeOutDuration: 250 },
    StatusBar: { style: 'DARK', overlaysWebView: true },
  },
};

export default config;
