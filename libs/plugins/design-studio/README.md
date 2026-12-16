# @aglyn/plugins-design-studio

The source of **Design Studio**, a marketplace plugin the Aglyn org publishes. Shoppers put names, numbers, logos and colors on a store's own print templates, see every side live, and add it to the cart; the order carries the design and a print pack (SVG artwork, its fonts, a preview PNG).

It is not a first-party plugin. It is not in `plugins.config.json` and no app imports it. Sites get it by installing it from the marketplace. It ships as a staff-signed bundle, so it runs in the page itself and renders on the server.

- `src/site.ts`: the nine site elements and their Interactions commands.
- `src/console.ts`: the console's Design Studio page and the order-line widget.
- `src/lib/model`: templates, designs, artwork checks, SVG recolor, print file and zip.
- `LISTING.md`: the marketplace listing's text, categories and pictures. Paste it into the listing editor when it changes.

Build and check the bundle:

```bash
npx nx run plugins-design-studio:bundle --skip-nx-cache
node tools/scripts/verify-plugin-bundle.mjs dist/marketplace/design-studio/plugin.bundle.mjs dist/marketplace/design-studio/manifest.json
```

The user guide is `apps/docs/docs/commerce-and-bookings/commerce/design-studio.md`.
