# Convert Everything checkpoint

## First stable release · 1.0.0

The YouTube workspace shows the video's thumbnail after a supported link is entered. It loads the image from YouTube and keeps the download controls available if the image cannot load.

All 61 regression tests passed, including LibreOffice. The Windows x64 packaged desktop smoke test passed, including thumbnail loading and failure handling. A separate live check confirmed that a real YouTube thumbnail appears and is removed when the field is cleared.

The unsigned setup is `release/1.0.0/Convert-Everything-Setup-1.0.0-x64.exe` (238,472,963 bytes), with SHA-256 `acb800df4fb76156bfc744c4ffbcce62ba2f8dad38cb57c767793b02eb7ada0e`. The SHA-512 and size match `latest.yml`. The installer, update metadata, application source and verified third-party source materials accompany the `v1.0.0` release.

## First public release candidate · 22 December 2026

Version 0.7.0 adds check, download, and restart-to-install controls for GitHub releases. The application is licensed under GPL-3.0-only. The Windows package includes an in-app license notice, npm and native library license texts, and the original FFmpeg and yt-dlp notices. The FFmpeg bundle is the pinned Windows x64 LGPL shared build `n9.1-55-g7b14643730-20261222`.

The release directory contains the installer, its blockmap and `latest.yml`, a third-party source ZIP with checksums and pinned dependency references, and the original verified FFmpeg binary archive. The third-party source and licensing directions must accompany the installer when it is published.

The final Windows x64 setup is `release/0.7.0/Convert-Everything-Setup-0.7.0-x64.exe` (238,472,593 bytes). Its SHA-256 is `964430a024e1f3d993b9fc4ecb4018c82b2cb9842f98e97ef9becd85b40021e5`. Its SHA-512 and size match `latest.yml`, the packaged application files match the production build, and the installer payload's executable, application archive, updater configuration and sampled licenses matched the packaged files. The third-party source ZIP contains 54 checksum-verified upstream source and license files alongside the pinned dependency manifests.

All 61 regression tests passed with the local LibreOffice QA copy. The packaged-app smoke test passed offline image and media conversion, all PDF edits, folder previews, the downloader UI and license-notice access. The isolated Windows update test installed 0.7.0, downloaded 0.7.1 using the production updater code and a local feed, installed it, and confirmed the automatic relaunch. Its Windows registration, installation directory, and test profile were subsequently cleaned up. The full npm security audit reported zero known vulnerabilities.

The installer is unsigned. `npm run dist:win:signed` is available for a future build with a valid code-signing certificate or signing service. The clean native Windows installation test was intentionally deferred.

## YouTube downloads · 20 December 2026

Version 0.6.0 adds a YouTube tab for downloading individual videos and Shorts as MP3 audio or MP4 video up to 1080p. The jobs share the existing queue, output folder, progress, cancellation and atomic publication logic. The installer includes yt-dlp 2026.12.12 and Deno 2.9.9 alongside FFmpeg.

The unsigned Windows x64 installer is `release/0.6.0/Convert-Everything-Setup-0.6.0-x64.exe` (237,988,255 bytes). Its SHA-256 is `1df9c493e551b1de65884e74b796db805df5339423d188d93d40d2aeeccfcacd`.

55 regression tests passed and three LibreOffice-dependent tests were skipped. The packaged desktop smoke test passed the downloader setup and URL validation, image and media conversions, PDF editing and folder preview. In a separate live test, the downloader converted Blender's Sintel trailer into MP3 and H.264/AAC MP4, verified with ffprobe. A cancelled download left no temporary files. Setup installation and uninstall were not exercised for this build.

## App-wide resizing and PDF zoom · 11 December 2026

Version 0.5.3 lowers the minimum window size to 440 × 430. The navigation, converter queue and settings, and PDF editor panels reflow at narrow widths. The PDF preview offers zoom in, zoom out, Fit page, and Fit width. Zoomed pages scroll within the preview.

The unsigned Windows x64 installer is `release/0.5.3/Convert-Everything-Setup-0.5.3-x64.exe` (185,351,023 bytes). Its SHA-256 is `8b6f082488125e03613dc50e842abbdf3188b4ddd95ed6aacfc6579473fb641f`.

All 57 regression tests passed. The native-dialog packaged app test checked both tabs at the minimum window size, maximized, fullscreen, and restored. It also checked the PDF zoom controls, scrolling, tab switching, and all five PDF edits. The packaged executable and app archive matched the installer payload. Testing used Windows on Arm with x64 emulation.

Screenshots are in `test-results/converter-compact-0.5.3.png`, `test-results/converter-wide-0.5.3.png`, `test-results/pdf-fullscreen-0.5.3.png`, and `test-results/pdf-zoom-0.5.3.png`.

## Resizable layout and Save as · 11 December 2026

Version 0.5.2 gives the PDF preview more space as the window grows. The converter and PDF editor adapt to the available width. Use **Save as…** for a single conversion or a PDF edit to choose the folder and filename in the Windows dialog. Use the output folder for automatic names and batches. PDF results also report the saved size beneath the save buttons.

The unsigned Windows x64 installer is `release/0.5.2/Convert-Everything-Setup-0.5.2-x64.exe` (185,349,780 bytes). Its SHA-256 is `f23573aadfa697f2412df271c5a7bf28a707cef7a72c3cc7a381418719cb173c`.

All 57 regression tests passed. The packaged app passed the offline test through the native Windows dialogs. The test covered cancelling Save as, saving a renamed image and PDF outside the preset folder, preserving batch conversion, and resizing from a compact window to maximized and fullscreen and back. The tested executable, app archive, and QPDF executable matched the installer payload. Testing used Windows on Arm with x64 emulation.

Screenshots are in `test-results/pdf-fullscreen.png` and `test-results/pdf-output-size.png`.

## PDF results sizes · 11 December 2026

Version 0.5.1 shows the saved file size in PDF results and in the result preview. Hover over the size for the exact byte count. Compression reports its percentage savings.

The unsigned Windows x64 installer is `release/0.5.1/Convert-Everything-Setup-0.5.1-x64.exe` (185,348,476 bytes). Its SHA-256 is `327c082f29873d8b5a8064de7c0f14686aac4f1ff1062bab863579bba6cab47e`.

All 56 regression tests passed. The offline packaged-app test used native dialogs and matched the size shown in the editor against each of the five PDF edit outputs. The packaged executable, app archive, and QPDF executable matched the installer payload. Testing used Windows on Arm with x64 emulation.

## Windows x64 PDF editor build · 11 December 2026

Version 0.5 moves PDF tools into a dedicated tab with an offline page preview. The editor supports selecting pages from thumbnails, ordering the files in a merge, and previewing saved copies. PDFs larger than 64 MiB use typed page ranges.

| Artifact | Location |
| --- | --- |
| Installer | `release/0.5.0/Convert-Everything-Setup-0.5.0-x64.exe` |
| Packaged application | `release/0.5.0/win-unpacked/Convert Everything.exe` |
| PDF editor screenshot | `test-results/pdf-editor-selection.png` |

The unsigned installer is 185,348,323 bytes. Its SHA-256 is `96ee30ead1dfc4bf43ae44b6ec34ab82d343c0baee7df9512b41681ee805ded8`.

All 56 regression tests passed. The packaged app passed the offline desktop test with native dialogs, including page rendering, thumbnail selection, edit state across tab switches, all five PDF operations, and preview of a saved copy. Tests ran on Windows on Arm under x64 emulation. The installer payload matched the verified app executable, app archive, QPDF executable, and sampled PDF preview resources. Installation on a clean Windows x64 system remains to be tested.

## Windows x64 PDF tools build · 11 December 2026

Version 0.4 adds local PDF compression, ordered merge, page extraction and reordering, page removal, and rotation. PDF edits use the same job queue and save separate copies. The installer bundles QPDF 12.4.3 and its license.

| Artifact | Location |
| --- | --- |
| Installer | `release/0.4.0/Convert-Everything-Setup-0.4.0-x64.exe` |
| Packaged application | `release/0.4.0/win-unpacked/Convert Everything.exe` |
| PDF tools screenshot | `test-results/pdf-tools.png` |

The unsigned installer is 183,419,772 bytes. Its SHA-256 is `802031d2bda65327e519d9122adc54fb13557f816abf4a0b4f77483b91d895ad`.

All 56 regression tests passed, including comparisons of compressed content and ordered pages, encryption handling, and QPDF image compression. The offline packaged-app test used the native file pickers and exercised all five PDF operations. Visual review confirmed the page count, order, and rotation in the exported files. Tests ran on Windows on Arm under x64 emulation.

An existing installation triggered the installer smoke test's guard. The packaged app and final setup payload matched for the executable, app archive, QPDF binaries, and license. Setup and uninstall remain to be tested on a clean Windows profile.

## Windows x64 documents and folders build · 11 December 2026

Version 0.3 adds DOCX and ODT export to PDF through a detected LibreOffice installation. The app shows installation guidance while LibreOffice is unavailable. Folder import shows relative paths before adding files, with optional subfolder scanning, and uses the existing queue for mixed batches.

| Artifact | Location |
| --- | --- |
| Installer | `release/0.3.0/Convert-Everything-Setup-0.3.0-x64.exe` |
| Packaged application | `release/0.3.0/win-unpacked/Convert Everything.exe` |
| Folder preview screenshot | `test-results/folder-preview.png` |

The unsigned installer is 180,041,601 bytes. Its SHA-256 is `4c83be62f12e0b0d1ad113394ca8e444116e4efc076cbe397dde0bf627cf71b2`.

All 50 regression tests passed, including real Writer exports and cancellation cleanup. Both packaged app smoke runs passed on Windows on Arm under x64 emulation. One run checked missing LibreOffice guidance. The other converted the two documents found in the confirmed folder preview. Visual review of both two-page PDFs verified the table, embedded image, and page break.

The exact installer passed Windows setup, product registration, offline conversion through the native pickers, and uninstall cleanup. The installed app also passed image and media regression checks, including video cancellation and queue recovery.

The LibreOffice QA copy is a workspace-only extraction under `vendor/libreoffice-qa`. PDF export requires a separate LibreOffice installation on the user's system. Clean native Windows x64 testing, signing, and the FFmpeg public distribution review remain open.

## Windows x64 audio and video build · 30 November 2026

Version 0.2 adds WAV → MP3, FLAC → WAV, MP4 → WebM and MP4 audio extraction to MP3. The installer includes FFmpeg and ffprobe with their shared libraries and license notices. Mixed image and media batches use the same sequential queue. Media progress shows a percentage when duration is available.

| Artifact | Location |
| --- | --- |
| Installer | `release/0.2.0/Convert-Everything-Setup-0.2.0-x64.exe` |
| Packaged application | `release/0.2.0/win-unpacked/Convert Everything.exe` |
| Verified media archive | `vendor/ffmpeg-n9.1-7-gb19b76de55-win64-lgpl-shared-9.1.zip` |

The unsigned 0.2 installer is 179,996,034 bytes. Its SHA-256 is `2a710c0b3ee30fcd5bde32f91bafc0a268a2dfb41a52b5babce0dfc780232b32`.

All 37 regression tests passed. The packaged app passed the offline desktop test through the native pickers, with output codecs verified by ffprobe. The test observed video progress, cancelled the running job, checked for leftover output and verified the next queued file finished. The progress screenshot is in `test-results/media-progress.png`.

The installer smoke test also passed Windows setup, product registration, native file and folder selection, offline conversion of all four media profiles, cancellation recovery, and uninstall cleanup. The installed app ran with only Windows system directories on its PATH.

The test machine uses Windows on Arm with x64 emulation. A clean native Windows x64 test and the public distribution review remain open. The pinned build and corresponding source revision are recorded in `build/ffmpeg-notice.txt`.

## Windows x64 image release · 28 November 2026

The current source and installer use the product name **Convert Everything**. The installer retains the original installation identity for upgrades. The default desktop profile can read the prototype's saved image settings.

| Artifact | Location |
| --- | --- |
| Installer | `release/Convert-Everything-Setup-0.1.0-x64.exe` |
| Packaged application | `release/win-unpacked/Convert Everything.exe` |
| Previous prototype build | `release/previous-prototype/` |

The unsigned installer is 128,318,010 bytes. Its SHA-256 is `398e8235779f97390400411290e80d2d59d4441ae468afae4d80b03fc2240f6a`.

## Verification

All 25 engine and workspace tests passed on Windows, including six directed format pairs, animation and corruption handling, collision naming, permissions, cancellation and preference continuity. Type checking and Windows packaging passed. The packaged executable and installer report the correct product name and version.

The x64 installer passed the complete install, convert and uninstall test on the Windows on Arm development machine under x64 emulation. The test verified Windows registration and both shortcut targets, selected a PNG and output folder using the native pickers, and decoded the saved JPEG to check its dimensions and white matte. The renderer ran offline and the installed app's PATH contained only Windows system directories. The source and pre-existing output were preserved. Drag and drop, corrupt input and saved preferences across a restart also passed.

Uninstall removed the test installation, shortcuts and registry entries. Current packaged-app screenshots are in `test-results/empty.png` and `test-results/queue.png`. Only the test driver changed, so the installer above is the exact artifact tested.

## Remaining acceptance check

Repeat installation on a clean native Windows x64 system with the network disconnected. Copy just the installer and a sample PNG, then install, convert the PNG to JPEG in a writable NTFS folder and open the saved result. This machine has no clean Windows x64 guest available.
