// Linux でビルドするとき、exe のアイコンとバージョン情報を resedit で書き込む (wine が要らない)
const path = require('path')
const fs = require('fs')
const ResEdit = require('resedit')
exports.default = async function (ctx) {
  if (ctx.electronPlatformName !== 'win32') return
  const exe = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.exe`)
  const version = ctx.packager.appInfo.version
  const exeData = ResEdit.NtExecutable.from(fs.readFileSync(exe), { ignoreCert: true })
  const res = ResEdit.NtExecutableResource.from(exeData)
  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(__dirname, '..', 'desktop', 'icon.ico')))
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, iconFile.icons.map(i => i.data))
  const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0]
  const [a, b, c] = version.split('.').map(Number)
  vi.setFileVersion(a, b, c, 0, 1033)
  vi.setProductVersion(a, b, c, 0, 1033)
  vi.setStringValues({ lang: 1033, codepage: 1200 }, {
    FileDescription: 'Minecraft AI', ProductName: 'Minecraft AI', CompanyName: 'kengo Studio',
    LegalCopyright: 'Copyright (c) 2026 kengo', OriginalFilename: 'Minecraft AI.exe', InternalName: 'Minecraft AI',
    FileVersion: version, ProductVersion: version
  })
  vi.outputToResourceEntries(res.entries)
  res.outputResource(exeData)
  fs.writeFileSync(exe, Buffer.from(exeData.generate()))
  console.log('  • afterPack: icon + version info set on', path.basename(exe))
}
