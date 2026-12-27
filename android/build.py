"""Build the offline Android app directly with JDK 17 and the Android SDK."""
import argparse, hashlib, subprocess, shutil, json, zipfile, os, tempfile
from pathlib import Path

here=Path(__file__).resolve().parent
def run(*args):
    subprocess.run([str(v) for v in args], check=True, cwd=here)
parser=argparse.ArgumentParser()
parser.add_argument('site',type=Path)
parser.add_argument('sdk',type=Path)
parser.add_argument('keystore',type=Path)
parser.add_argument('--build-tools',type=Path)
parser.add_argument('--platform',type=Path)
parser.add_argument('--output',type=Path,required=True)
args=parser.parse_args()
site=args.site.resolve()
sdk=args.sdk.resolve()
bt=args.build_tools or sdk/'build-tools'/'35.0.0'
platform=args.platform or sdk/'platforms'/'android-35'
if not (bt/'aapt2.exe').is_file() and not args.build_tools: bt=sdk/'android-15'
if not (platform/'android.jar').is_file() and not args.platform: platform=sdk/'android-35'
if not (bt/'aapt2.exe').is_file() or not (platform/'android.jar').is_file():
    raise RuntimeError('Install Android SDK Platform 35 and Build-Tools 35.0.0, or specify their paths')
jdk=Path(os.environ['JAVA_HOME'])/'bin'
scratch=tempfile.TemporaryDirectory(prefix='pokeduel-build-')
build=Path(scratch.name)
root=here/'app'
out=args.output.resolve()
out.parent.mkdir(exist_ok=True,parents=True)
if not os.environ.get('DUEL_SIGN_PASS') or not args.keystore.is_file():
    raise RuntimeError('Missing local signing credentials')
res=build/'res'
shutil.copytree(root/'res',res,dirs_exist_ok=True)
(res/'drawable-nodpi').mkdir(exist_ok=True)
shutil.copyfile(site/'install/icon-512.png',res/'drawable-nodpi/icon.png')
manifestPath=root/'AndroidManifest.xml'
run(bt/'aapt2.exe','compile','--dir',res,'-o',build/'res.zip')
run(bt/'aapt2.exe','link','-o',build/'base.apk','--manifest',manifestPath,
    '-I',platform/'android.jar','--min-sdk-version','26','--target-sdk-version','35',
    '--no-auto-version',build/'res.zip')
cls=build/'classes'
cls.mkdir(exist_ok=True)
sources=[root/'MainActivity.java']
run(jdk/'javac.exe','-encoding','UTF-8','--release','8','-classpath',platform/'android.jar','-d',cls,*sources)
run(jdk/'java.exe','-cp',bt/'lib/d8.jar','com.android.tools.r8.D8','--release','--lib',platform/'android.jar',
    '--min-api','26','--output',build,*sorted(cls.rglob('*.class')))
manifest=json.loads((site/'mobile/resources.json').read_bytes())
payload={}
def add(name,data):
    assert not name.startswith('/') and '..' not in name and name not in payload and '\\' not in name, name
    payload[name]=data
for f in manifest['files']:
    u=f['url']
    relative=u[1:]+('index.html' if u.endswith('/') else '')
    # The browser installer, CDN fallbacks and download archives are unused in the APK.
    if u.startswith('/install/') and not u.endswith('.png'):continue
    asset=(site/relative).resolve()
    assert asset.is_relative_to(site) and asset.is_file() and asset.suffix.lower() in {
        '.js','.css','.html','.png','.webp','.ttf','.webmanifest','.mp3','.glb','.json'
    }, relative
    data=asset.read_bytes()
    if f['type'].startswith('text/') or f['type'].endswith('json'):
        data=data.replace(b'\r\n',b'\n')
    if hashlib.sha256(data).hexdigest()!=f['hash']:
        raise ValueError('Regenerate offline manifest before shipping: '+relative)
    add(relative,data)
for f in (site/'assets/official').glob('*.png'):add('assets/official/'+f.name,f.read_bytes())
add('__site_stamp.json',(site/'__site_stamp.json').read_bytes())
assert 'mobile/placements.js' in payload
assert sum(f.startswith('assets/official/') for f in payload) == 51
for suf,count in [('.glb',51),('.mp3',5)]:
    assert len([f for f in payload if f.endswith(suf)])==count
for name,count in [('art',51),('thumbs',51),('deck',16)]:assert sum(f.startswith('mobile/'+name+'/') for f in payload)==count
# Package a separate APK-only runtime. Keep the website's signed-off resources unchanged.
import sys
sys.dont_write_bytecode = True
sys.path.insert(0, str(site / 'android'))
from phone_build import specialize
specialize(payload)
with zipfile.ZipFile(build/'base.apk','a') as pack:
    pack.write(build/'classes.dex','classes.dex',compress_type=zipfile.ZIP_DEFLATED)
    for name,data in sorted(payload.items()):
        compressed=not (name.startswith('native/layers/') or name.endswith(('.webp','.mp3','.png')))
        pack.writestr('assets/game/'+name,data,compress_type=zipfile.ZIP_DEFLATED if compressed else zipfile.ZIP_STORED,compresslevel=5 if compressed else None)
run(bt/'zipalign.exe','-f','-P','16','4',build/'base.apk',build/'aligned.apk')
signer=[jdk/'java.exe','-jar',bt/'lib/apksigner.jar']
run(*signer,'sign','--ks',args.keystore,'--ks-key-alias','pokeduel','--ks-pass','env:DUEL_SIGN_PASS',
    '--key-pass','env:DUEL_SIGN_PASS','--v4-signing-enabled','false','--v3-signing-enabled','true',
    '--v2-signing-enabled','true','--out',out,build/'aligned.apk')
run(*signer,'verify','--verbose',out)
run(bt/'zipalign.exe','-c','-P','16','4',out)
with zipfile.ZipFile(out) as pack:
    assert not pack.testzip()
    assert len(set(pack.namelist()))==len(pack.namelist())
    for name,data in payload.items():assert pack.read('assets/game/'+name)==data,name
    assert 'assets/game/qa.js' not in pack.namelist()
badging=subprocess.check_output([str(bt/'aapt.exe'),'dump','badging',str(out)]).decode('utf-8','replace')
assert 'uses-permission' not in badging
assert 'launchable-activity' in badging and 'application-debuggable' not in badging
print('APK',out.name,out.stat().st_size,'bytes',len(payload),'assets, zero permissions')
print('SHA-256',hashlib.sha256(out.read_bytes()).hexdigest())
scratch.cleanup()
