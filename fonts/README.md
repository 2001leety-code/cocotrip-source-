# PDF 글꼴

서버 Chromium(`@sparticuz/chromium`)에는 한·중·일 글꼴이 없다. `vercel.json` 의 `includeFiles` 로 PDF 를 만드는 함수에 이 폴더를 싣는다.

- 바우처: `api/booking-processor.js`, `api/voucher.js`, `api/modifyBooking.js`
- 일정표: `api/pdf/generate.js`
- 글꼴 순서: `api/_shared/pdf-fonts.js`

출처: https://github.com/notofonts/noto-cjk 태그 `Sans2.004` (커밋 `523d033d6cb47f4a80c58a35753646f5c3608a78`), `Sans/SubsetOTF/`
라이선스: SIL Open Font License 1.1 (`OFL.txt`, 같은 커밋의 `LICENSE`)

| 파일 | 크기(바이트) | SHA-256 |
| --- | --- | --- |
| `NotoSansKR-Regular.otf` | 4644748 | `69975a0ac8472717870aefeab0a4d52739308d90856b9955313b2ad5e0148d68` |
| `NotoSansKR-Bold.otf` | 4816044 | `5a6ceb287ed2fc6cfc6213144ebea68cbd94b20fc9eb873d8486493bf02d9bda` |
| `NotoSansJP-Regular.otf` | 4533028 | `dff723ba59d57d136764a04b9b2d03205544f7cd785a711442d6d2d085ac5073` |
| `NotoSansJP-Bold.otf` | 4656448 | `1b0edfb500b73a4fa8a4fcaae1bbbd403994e08e73e3e0da37e70d3853f42c5f` |
| `NotoSansSC-Regular.otf` | 8331336 | `faa6c9df652116dde789d351359f3d7e5d2285a2b2a1f04a2d7244df706d5ea9` |
| `NotoSansSC-Bold.otf` | 8543168 | `c6cb5a93abaa9edc8ee7463b7ebb7f42d618d40e6ed2f7a5371c97b0b64767c0` |
