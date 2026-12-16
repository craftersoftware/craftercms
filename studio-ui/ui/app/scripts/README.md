![npm (scoped)](https://img.shields.io/npm/v/@craftercms/studio-ui?style=plastic)

# studio-ui
Studio UI is the authoring interface for CrafterCMS.

This package enables building CrafterCMS extensions using all of its native UI components, utils and APIs.
To inspect this package and see what's available please browse:
https://github.com/craftersoftware/craftercms/tree/develop/studio-ui/ui/app/src

Other resources:
- https://github.com/craftersoftware/craftercms
- https://craftercms.com/docs/current/reference/modules/studio.html#rest-api
- https://app.swaggerhub.com/apis/craftercms/studio
- https://github.com/craftersoftware/craftercms/tree/develop/studio-ui
- https://github.com/craftersoftware/craftercms/tree/develop/studio

## The `craftercms` global and the plugin contract

- **Typings for `window.craftercms`.** Importing anything from `@craftercms/studio-ui` makes `craftercms` (and
  `window.craftercms`) typed, with no `@ts-ignore`. A plugin that only imports deep paths (`@craftercms/studio-ui/utils/dialogs`)
  adds `/// <reference types="@craftercms/studio-ui" />` to one of its files, or `"types": ["@craftercms/studio-ui"]` to
  its `tsconfig.json`. The type is `CrafterCMSGlobal`, also exported.
- **What is stable.** `CONTRACT.md` and `contract.json`, at the root of this package, list what a plugin may import from
  Studio, since which version, and which exports are beta (they may change within 5.x). Stable exports are frozen until 6.0.
