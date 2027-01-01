// electron-builder runs this before transforming the packaged package.json.
// Only an Actions build can opt in automatically, never the runtime environment.
module.exports = function beforePack({packager,electronPlatformName,targets,arch}) {
    if (process.env.GITHUB_ACTIONS === 'true') {
        if (process.env.PLUS_CHANNEL && !process.env.PLUS_BUILD_TIME) throw Error('Missing build preparation');
        const metadata = process.env.PLUS_BUILD_TIME
            ? require('./development-build.cjs').developmentBuild(process.env).metadata
            : {plusBuild:'ci'};
        packager.config.extraMetadata = { ...packager.config.extraMetadata, ...metadata };
    }
    if (electronPlatformName === 'linux' && targets.some(t=>t.name === 'appImage')) {
        return stageAppImageTools(arch);
    }
};

// Use the pinned FUSE2 runtime and packer, without redistributing the
// toolset's optional legacy Ubuntu libraries (including libindicator).
// Electron links against the desktop's own libraries.
async function stageAppImageTools(arch) {
    const path = require('node:path');
    const fs = require('node:fs/promises');
    const { Arch } = require('builder-util');
    if (![Arch.x64,Arch.arm64].includes(arch) || process.platform !== 'linux' || process.arch !== 'x64') {
        throw Error('The AppImage build requires a Linux x64 runner');
    }
    const { getAppImageTools } = require('app-builder-lib/out/toolsets/linux.js');
    const { runtime, mksquashfs, desktopFileValidate } = await getAppImageTools('0.0.0',arch);
    const root = path.resolve(__dirname,'../out');
    await fs.mkdir(root,{recursive:true});
    const dir = await fs.mkdtemp(path.join(root,'appimage-'));
    await fs.mkdir(path.join(dir,'lib','x64'),{recursive:true});
    await fs.mkdir(path.join(dir,'linux-x64'));
    await fs.copyFile(runtime,path.join(dir,'runtime-'+Arch[arch]));
    await fs.copyFile(mksquashfs,path.join(dir,'linux-x64','mksquashfs'));
    await fs.copyFile(desktopFileValidate,path.join(dir,'linux-x64','desktop-file-validate'));
    process.env.APPIMAGE_TOOLS_PATH = dir;
}
