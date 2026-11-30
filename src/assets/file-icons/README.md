# File-type icons

Microsoft's Fluent UI file-type icons ("item types"), downloaded from Microsoft's Fluent CDN at
`https://res.cdn.office.net/files/fabric-cdn-prod_20261110.001/assets/item-types/{16,40}/<name>.svg`
(the base URL `@fluentui/react-file-type-icons` 8.18.4 uses). Bundled so the app makes no requests to Microsoft
when it shows an attachment.

The icons are Microsoft's and are not covered by this repository's licence. Their use is subject to the
Microsoft Fluent UI assets licence: https://aka.ms/fluentui-assets-license

`16/` is for compact chips (Compose), `40/` for the attachment cards in the reading pane.
`src/components/FileIcon.tsx` maps file extensions and kinds to these names.
