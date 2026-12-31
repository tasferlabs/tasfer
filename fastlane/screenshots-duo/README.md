# iPhone Duo App Store screenshots

Opaque images for the two iPhone Duo slots, English only: the inner screen
(`open-*`, 2853x2007) and the outer screen (`closed-*`, 1398x2034). Keep between
one and ten per slot.

They live outside `fastlane/screenshots/` because the `ios screenshots` lane and
the fastlane version we pin do not know these sizes and would stop on them. Add
them by hand in App Store Connect.

## Regenerate

```sh
npm --prefix brand run generate:app-store-screenshots -- --duo
```

This redraws the pictures around the screens in `source/`. To take new screens,
run the app in the iPhone Duo simulator and save full-size captures under the
same names, without the keyboard:

```sh
xcrun simctl io <device> screenshot --display=LCD-1 open-light-roadmap.png
xcrun simctl io <device> screenshot --display=LCD closed-light-roadmap.png
```
