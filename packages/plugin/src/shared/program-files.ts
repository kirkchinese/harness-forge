/**
 * The file names a program started by name may have.
 * @module @kirkchinese/harness-forge
 */

/**
 * The file names `name` may stand for, in the order they are tried. On Windows this is cmd's rule: "If the command
 * name includes a file extension, the shell searches each directory for the exact file name specified by the command
 * name. If the command name does not include a file extension, the shell adds the extensions listed in the PATHEXT
 * environment variable, one by one" ("Command Search Sequence",
 * https://learn.microsoft.com/en-us/previous-versions//cc723564(v=technet.10)). Only a `PATHEXT` extension counts,
 * because only those files start: npm's cmd-shim writes an extensionless sh script next to every `.cmd`, which
 * CreateProcess cannot run. Elsewhere the name is the file.
 */
export function programFileNames(name: string, env: NodeJS.ProcessEnv): readonly string[] {
  if (process.platform !== 'win32') return [name]
  const extensions = (env['PATHEXT'] ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(extension => extension.length > 0)
  const lower = name.toLowerCase()
  if (extensions.some(extension => lower.endsWith(extension.toLowerCase()))) return [name]
  return extensions.map(extension => `${name}${extension}`)
}
