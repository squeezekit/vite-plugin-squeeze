# Draco decoder

`draco_wasm_wrapper.js` and `draco_decoder.wasm` open models that are compressed with Draco. PlayCanvas and PixiJS 3D need them, and bring none along.

They are unchanged copies from `three/examples/jsm/libs/draco` in three.js 0.188. `test/offline.test.ts` compares them. To update them, update `three` and copy both files.

Copyright The Draco Authors, [Draco](https://github.com/google/draco), under the Apache License 2.0. The text is in [LICENSE](LICENSE).
