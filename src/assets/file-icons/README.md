# Office file-type icons

Microsoft's Fluent UI file-type icons for Word (`docx`), Excel (`xlsx`), PowerPoint (`pptx`) and CSV (`csv`), at
16px (Compose chips) and 40px (drawn at 32px on the attachment cards in the reading pane). Downloaded from
Microsoft's Fluent CDN, `https://res.cdn.office.net/files/fabric-cdn-prod_20261110.001/assets/item-types/{16,40}/<name>.svg`,
the base URL `@fluentui/react-file-type-icons` 8.18.4 uses. They're bundled so the app makes no requests to
Microsoft when it shows an attachment.

## Licence

These icons are Microsoft's and are not covered by this repository's licence. They're licensed under the Microsoft
Fabric Assets License Agreement (https://aka.ms/fluentui-assets-license; the November 2019 version was the one
reviewed). In short:

- The licence is granted for apps that use a Microsoft API to access or interact with a Microsoft service. This app
  qualifies through Microsoft Graph and Outlook on the web.
- File-type icons are permitted only "where file type icons are used to represent and/or launch Office files", and
  anything the licence doesn't cover is forbidden. **So only Office files get these icons.** PDFs, images, archives
  and every other type use our own icons in `src/components/FileIcon.tsx`. Don't add other Fluent icons here.
- Don't alter, recolour, crop or animate the icons, and don't use them to represent this app or imply Microsoft
  endorsement.
- Microsoft can end the licence or change its terms at any time, and expects outdated icons to be replaced.
