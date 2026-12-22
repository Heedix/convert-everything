# Source distribution

The application is GPL-3.0-only. Its release tag identifies the source used to build the installer. The third-party components keep their own licenses. The `THIRD_PARTY_NOTICES.txt` file explains where to find their licenses inside the installed application.

Each binary release includes `Convert-Everything-Third-Party-Sources-<version>.zip`. The archive contains upstream source archives, build recipes and exact dependency source references. `source-archives.json` records the downloaded source URLs and SHA-256 checksums. The original verified FFmpeg binary archive also accompanies the release to make the package reproducible after upstream daily release files expire.

## Obtain the matching sources

- **FFmpeg:** use `ffmpeg-source.zip` and `ffmpeg-build-recipes.zip` with `ffmpeg-buildconf.txt`. A selection of native dependency sources is also mirrored in the archive. Dependency repositories and revisions are listed in `ffmpeg-dependency-source-references.txt`. For a Git dependency, clone the listed `SCRIPT_REPO` and check out the matching `SCRIPT_COMMIT`. SVN dependencies use the specified `SCRIPT_REV`. LAME's complete source at revision 7153 is accessible at [the pinned SVN directory](https://svn.code.sf.net/p/lame/svn/!svn/bc/7153/trunk/lame/). The supplied upstream recipes contain the download commands, patches, configuration and build scripts for the dependencies. The release variant is Windows x64, LGPL, shared.
- **yt-dlp:** use `yt-dlp-build-source.zip`, the official source tarball and `Python-3.14.11.tgz`. The pinned Python packages used by the Windows build are mirrored as source archives. `yt-dlp-dependency-sources.json` lists the remaining versioned source distributions and their SHA-256 hashes from the upstream lockfile. The upstream checkout includes its PyInstaller build scripts and workflow.
- **Deno:** use `deno-2.9.9-source.tar.gz` and the exact Rust crate source URLs, versions and hashes in `deno-dependency-sources.json`, generated from the included `Cargo.lock`. Git dependency entries contain their original pinned source references.
- **sharp/libvips:** use `sharp-0.35.5-source.zip`, `libvips-8.18.7-source.zip`, the sharp-libvips and Windows MXE recipe archives and `sharp-libvips-versions.json`. The MXE recipe archives contain the dependency sources' version and download declarations and build patches.
- **QPDF:** use `qpdf-12.4.3-source.zip`, including its build and dependency configuration files.
- **Other npm components:** `npm-licenses.txt` lists package versions, repositories, package archive URLs and license texts. The application's locked npm dependency graph is included in its corresponding source. Electron, Chromium and PDF.js publish the release source and notices through their respective official projects.

The source archive is free to download. Some component dependencies are provided from their upstream source servers using the exact references in the archive. Keep the binary, source archive, and equivalent access to the referenced sources available together for the entire time the binary release is offered. Should an upstream source reference cease to be available, preserve and publish the matching source on an accessible server and update the directions next to the binary.

For source and binary licensing conditions, consult the full license texts in the installer and source package.
