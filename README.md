# Convert Everything

> **Disclaimer:** This project is 100% vibe-coded using AI. Use at your own risk.

Convert Everything is a Windows x64 file converter, PDF editor and YouTube downloader. It converts static JPEG, PNG and WebP, supports four audio and video profiles, and exports DOCX and ODT as PDF through LibreOffice. The installer includes the runtime, media tools, PDF engine, YouTube download tools, codecs and fonts. Install LibreOffice separately for document export.

| Source | Output | Profile |
| --- | --- | --- |
| WAV | MP3 | LAME variable bitrate |
| FLAC | WAV | PCM at the source bit depth, up to 32 bits |
| MP4 with video | WebM | VP9 video and Opus audio when present |
| MP4 with audio | MP3 | Extracts the first audio stream |
| DOCX or ODT | PDF | LibreOffice Writer export |

## Use the desktop app

1. Run `release/0.6.0/Convert-Everything-Setup-0.6.0-x64.exe` and open Convert Everything.
2. Drop files into the window, choose **Browse files**, or use **Import folder**. The queue shows each detected format and displays media duration when available.
3. Choose a batch output or override it for individual files. In a mixed batch, check the output shown on each row. JPEG and WebP offer a quality setting, and JPEG also offers a background color for transparency.
4. Choose an output folder and start conversion. For a single conversion, **Save as…** opens the Windows save dialog so you can also choose the filename. Jobs run one at a time, and media jobs show a percentage when the duration is known. Use the stop button to cancel a queued or running job, or the File Explorer button to reveal a finished file.

Convert Everything applies EXIF orientation, preserves alpha in PNG and WebP, and leaves source files intact. If a name is taken, the next output uses a suffix such as `photo (2).jpg`. A failed job reports its error and the queue continues. Batch defaults persist between launches.

**Import folder** shows supported filename candidates before adding them to the queue. Select **Include subfolders** to scan recursively. The preview skips filesystem links and shows paths relative to the chosen folder. File contents are checked as candidates enter the queue.

Install LibreOffice to enable PDF conversion, then use **Check again** in the app. A portable or nonstandard installation can be selected at launch by setting `CONVERT_EVERYTHING_SOFFICE` to the absolute path to its `soffice.com` or `soffice.exe`. [LibreOffice download](https://www.libreoffice.org/download/)

## Edit PDFs

Switch to the **PDF editor** tab or choose **Edit PDF** on a file in the converter queue. Add PDFs from the file list, then click a page thumbnail to preview it. Use **+**, **−**, **Fit page**, or **Fit width** to adjust the preview. Scroll within the page when zoomed in. For page edits, click thumbnails to select pages or enter page numbers and ranges. Pick an output folder and select **Save edited PDF**, or use **Save as…** to choose a location and filename in the Windows save dialog. After the edit saves a copy, **Output size** appears beneath the save buttons. **PDF results** lets you preview earlier copies.

- **Compress PDF** offers lossless compression and optional image recompression. **PDF results** also shows how much smaller the saved copy is.
- **Merge PDFs** combines 2 to 50 files in the order shown. Use the arrow buttons to reorder them.
- **Keep pages** extracts selected pages in the order entered. **Remove pages** cuts the selected pages and preserves the order of the rest.
- **Rotate pages** turns the selected pages by 90°, 180°, or 270°.

Enter page numbers and ranges such as `1-3, 5`. Previews support PDFs up to 64 MiB. Larger PDFs still accept page numbers. For an encrypted PDF, add an unlocked copy. Preview rendering and edits run locally through PDF.js and QPDF. [PDF.js](https://mozilla.github.io/pdf.js/) · [QPDF release](https://github.com/qpdf/qpdf/releases/tag/v12.4.3)

## Download YouTube videos

Open the **YouTube** tab, paste a link to an individual video or Short, choose **MP3** or **MP4**, and select an output folder. MP3 uses high-quality variable bitrate audio, and MP4 uses compatible H.264 video up to 1080p with audio when available. Jobs share the main conversion queue and can be cancelled. Videos are downloaded over the internet and converted locally using yt-dlp and FFmpeg.

The Windows installer includes [yt-dlp 2026.12.12](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.12.12) and [Deno 2.9.9](https://github.com/denoland/deno/releases/tag/v2.9.9), including the bundled yt-dlp third-party notices and Deno's upstream license. For a newer compatible executable, set `CONVERT_EVERYTHING_YTDLP` and `CONVERT_EVERYTHING_DENO` to their absolute paths before launching the app. Download material you have permission to save.

## Build and verify

Use Windows x64, Node.js 22.13 or newer, and npm. The first development build needs internet access to fetch packages, Electron, the installer tools, and the pinned FFmpeg and QPDF archives.

```powershell
npm ci
npm run prepare:media
npm run prepare:pdf
npm run prepare:youtube
npm run dev
```

To run the tests, build the installer and exercise the packaged executable:

```powershell
npm test
npm run dist:win
npm run test:desktop
```

The desktop smoke test uses temporary fixtures and a fresh profile. It checks PDF edits, image and media conversion, progress, cancellation, folder previews, nested import and document export with the renderer offline. On a system without LibreOffice it checks the installation guidance. The default test supplies paths at the dialog boundary. On Windows, `npm run test:desktop -- --native-dialogs` drives the actual file and folder pickers. To test an installed copy, pass its executable path after `npm run test:desktop --`.

To exercise setup and uninstall on a Windows test machine, run the following from the project directory. The script installs under the current user's temporary directory, verifies Windows registration and shortcuts, runs the offline conversion through the native pickers, then uninstalls. It checks for an existing installation before starting.

```powershell
.\scripts\smoke-installer.ps1 -Installer .\release\0.6.0\Convert-Everything-Setup-0.6.0-x64.exe
```

## File handling

Images are limited to 100 megapixels and 256 MiB per file, and document packages are limited to 512 MiB. Animated PNG and WebP images receive a per-file error. Convert Everything encodes into a temporary file in the destination folder and publishes the completed file using an exclusive hard link. Choose a writable folder on a filesystem with hard-link support, such as NTFS.

The React renderer accesses a typed preload bridge. Electron's main process owns source paths, folder selections, queue state and published output paths. A separate utility process handles images, and bundled FFmpeg and ffprobe subprocesses handle media. Each document export runs LibreOffice headlessly with its own temporary profile. The conversion registry in `src/shared/contracts.ts` supplies the format choices and validation rules. [LibreOffice command-line documentation](https://help.libreoffice.org/latest/en-GB/text/shared/guide/start_parameters.html)

## FFmpeg bundle

The installer includes the pinned Windows x64 shared build of FFmpeg and ffprobe. The build reports LGPL 3.0 or later. The bundled notice identifies its checksum, release, build recipe and source revision. Keep a copy of the checksum-verified ZIP for reproducible builds because the upstream daily release is subject to retention. A cached copy can be used with `.\scripts\prepare-media.ps1 -ArchivePath <zip>`. [Bundle notice](build/ffmpeg-notice.txt)

Before public distribution, make the exact corresponding source and dependency notices available for the selected build and complete the distribution review. [FFmpeg licensing guidance](https://www.ffmpeg.org/legal.html)
