# Wavelength WDK Mobile App

[![Built with WDK](../../assets/built-with-wdk.png)](https://wallet.tether.io/)

Wavelength/WDK wallet demo running on React Native

<p align="center">
  <img src="./docs/screenshot.png" alt="wdk-mobile app screenshot" width="300" />
</p>

## Usage

```sh
npm install
```

Metro packs the worklet (`worklet/driver-wdk.mjs`) through expo-bare-kit each
time it starts, and repacks it when the worklet or the wallet package changes.

### iOS

The Wavelength addon's prebuilds aren't committed, so build them once on a
fresh checkout (macOS with Xcode), and again after changing the addon or
moving to a new daemon release. Then prebuild again, which links the app's
addons:

```sh
npm run build:native -w @lightninglabs/wavelength-bare-addon
npx expo prebuild --clean -p ios
```

```sh
npm run ios
```

### Android

```sh
npm run android
```

On every `expo prebuild` the wallet's Expo plugin makes sure the iOS
xcframework and the Android `.aar` are staged, and adds the addon's pod.
`react-native.config.js` keeps `@lightninglabs/wavelength-react-native` off
iOS, where the addon already links the daemon.

## License

MIT
