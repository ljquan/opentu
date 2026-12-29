## 1. Announcement catalog and persistence

- [x] 1.1 Define typed static announcement data with stable IDs and publication windows
- [x] 1.2 Implement safe local acknowledgement reads and writes with session fallback
- [x] 1.3 Skip missing images and omit Muse Video 2.0 until a generated sample is available
- [x] 1.4 Document generated samples and bilingual copy in the contribution guide and PR template

## 2. Responsive announcement experience

- [x] 2.1 Add a deferred announcement modal that waits for app readiness
- [x] 2.2 Defer display while generation tasks or blocking dialogs are active
- [x] 2.3 Add accessible close and primary action behavior with acknowledgement
- [x] 2.4 Preload images before opening the responsive modal and suppress failed images without acknowledgement
- [x] 2.5 Add localized UI labels and announcement copy for supported locales

## 3. Verification

- [x] 3.1 Test first display, dismissal, action acknowledgement, and distinct IDs
- [x] 3.2 Test publication windows, storage failures, and image failures
- [x] 3.3 Test narrow viewport layout and modal coexistence with active work
- [x] 3.4 Run affected tests, typecheck, and production build
- [x] 3.5 Validate the OpenSpec change
