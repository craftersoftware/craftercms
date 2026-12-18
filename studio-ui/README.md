Crafter Studio UI
=================

Studio UI is the authoring interface for CrafterCMS. Learn more at http://craftercms.com/docs.

## Publishing the npm packages

Studio UI's npm packages (`@craftercms/studio-ui`, `@craftercms/experience-builder`, `@craftercms/uppy`,
`@craftercms/vite-plugin-studio`) are published by hand with `scripts/npm-release.mjs`, which dry-runs by default:

```sh
cd studio-ui
node scripts/npm-release.mjs studio-ui experience-builder            # dry run
node scripts/npm-release.mjs studio-ui experience-builder --publish  # publish
```

See [docs/npm-release.md](docs/npm-release.md) for the version and dist-tag rules and the CI sketch.

# Community
## Contributors
https://github.com/craftersoftware/craftercms/blob/develop/CONTRIBUTORS.md

## Code of Conduct
https://github.com/craftersoftware/craftercms/blob/develop/CODE_OF_CONDUCT.md

## Contributing
https://github.com/craftersoftware/craftercms/blob/develop/CONTRIBUTING.md

## Git Workflow
https://github.com/craftersoftware/craftercms/blob/develop/GIT_WORKFLOW.md
