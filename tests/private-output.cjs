// Only call this with an existing private scratch directory. Resolve symlinks
// before checking containment and pin the physical directory for later writes.
const {realpath, stat, writeFile} = require('node:fs/promises');
const {join, relative, resolve, isAbsolute, sep} = require('node:path');

async function privateOutput(directory) {
  const checkout = await realpath(join(__dirname,'..'));
  const target = await realpath(directory);
  if (!(await stat(target)).isDirectory()) throw Error('Expected an existing private directory.');
  for (const location of [resolve(directory), target]) {
    const rel = relative(checkout,location);
    if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+sep))
      throw Error('Keep private test artifacts outside the checkout.');
  }
  return async (name, bytes) => {
    if (!/^[a-z0-9-]+\.(png|zip)$/i.test(name)) throw Error('Invalid artifact name.');
    if (await realpath(target) !== target) throw Error('Private output directory moved.');
    const file = join(target,name);
    // Exclusive creation rejects existing files and symlinks, even dangling ones.
    await writeFile(file,bytes,{flag:'wx',mode:0o600});
    return file;
  };
}
module.exports = {privateOutput};

if (require.main === module) (async () => {
  const assert = require('node:assert/strict');
  const {mkdtemp, readFile, rm, symlink} = require('node:fs/promises');
  const temp = await mkdtemp(join(require('node:os').tmpdir(),'brane-output-test-'));
  try {
    await assert.rejects(privateOutput(__dirname), /outside the checkout/);
    const alias = join(temp,'alias');
    await symlink(join(__dirname,'..'),alias,'junction');
    await assert.rejects(privateOutput(join(alias,'tests')), /outside the checkout/);
    const write = await privateOutput(temp);
    const saved = await write('sample.png','first');
    await assert.rejects(write('sample.png','second'),{code:'EEXIST'});
    await assert.rejects(write('../file.png','escape'),/Invalid artifact name/);
    await symlink(saved,join(temp,'snapshot.zip'));
    await assert.rejects(write('snapshot.zip','second'),{code:'EEXIST'});
    assert.equal(await readFile(saved,'utf8'),'first');
    console.log('PASS private test output containment and exclusive creation');
  } finally { await rm(temp,{recursive:true,force:true}); }
})().catch(e=>{console.error(e.message);process.exitCode=1;});
