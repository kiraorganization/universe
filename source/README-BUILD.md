# Source of the site

This folder is the code the live site is built from. The published files (index.html,
assets/, library/, chapters.json, covers/) stay at the repository root exactly as Pages
serves them; nothing here changes them.

Build:

    npm ci
    npx vite build

Then copy the new build to the repository root:

    cp dist/index.html dist/version.json dist/sw.js dist/og.png .
    cp dist/index.html 404.html
    rm -rf assets covers && cp -r dist/assets dist/covers .
    cp public/chapters.json chapters.json
    cp public/covers.json covers.json
    cp public/library/*.json library/

Data that feeds the catalogue lives in `public/` (library/*.json, chapters.json,
covers.json) and is edited there before a build.
