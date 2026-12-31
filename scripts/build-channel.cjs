// electron-builder runs this before transforming the packaged package.json.
// Only an Actions build can opt in automatically, never the runtime environment.
module.exports = function beforePack({packager}) {
    if (process.env.GITHUB_ACTIONS === 'true') {
        const metadata = process.env.PLUS_BUILD_TIME
            ? require('./development-build.cjs').developmentBuild(process.env).metadata
            : {plusBuild:'ci'};
        packager.config.extraMetadata = { ...packager.config.extraMetadata, ...metadata };
    }
};
