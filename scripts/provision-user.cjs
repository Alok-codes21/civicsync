// Operator-only local account provisioning. Password through stdin, never command arguments.
const crypto=require('crypto')
if(process.argv.length<5||process.argv.length>6||!['citizen','official','reviewer','supervisor','intake'].includes(process.argv[4])){console.error('Usage: node scripts/provision-user.cjs username display-name role [email] < password-file');process.exit(1)}
const [username,name,role,emailArg]=process.argv.slice(2)
// A staff account must carry the address its second factor is emailed to, so staff roles
// require one; the account then signs in with the password plus that code, never the
// password alone.
const email=emailArg?require('../server/accounts.cjs').normalizeEmail(emailArg):null
if(emailArg&&!email){console.error('Email address is not usable');process.exit(1)}
if(role!=='citizen'&&!email){console.error('A staff role needs an email address for the sign-in code: node scripts/provision-user.cjs username name role email');process.exit(1)}
let input='';process.stdin.setEncoding('utf8');process.stdin.on('data',c=>{input+=c;if(input.length>512){console.error('Password input too long');process.exit(1)}})
process.stdin.on('end',()=>{const pw=input.replace(/\r?\n$/,'');if(typeof name!=='string'||!name.trim()||name.trim().length>100||/[\x00-\x1f\x7f]/.test(name)){console.error('Display name must be 1-100 characters with no control characters');process.exitCode=1;return}if(!/^[a-z0-9_-]{3,60}$/.test(username)||pw.length<12){console.error('Lowercase username and 12+ character password required');process.exitCode=1;return}const {db,stop}=require('../server/index.cjs');try{const salt=crypto.randomBytes(16).toString('hex'),hash=crypto.scryptSync(pw,salt,64).toString('hex');require('../server/accounts.cjs').ensureIdentityColumns(db);db.prepare('INSERT INTO users(username,passhash,name,role,email) VALUES (?,?,?,?,?)').run(username,`scrypt:${salt}:${hash}`,name.trim(),role,email);console.log(['Local account created:',username,role].concat(email?[email]:[]).join(' '))}catch(e){console.error('Account creation failed; existing accounts are not overwritten');process.exitCode=1}finally{stop()}})
