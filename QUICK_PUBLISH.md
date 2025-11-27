# Quick Publishing Guide

## ⚠️ Prerequisites

**Node.js Version**: You need Node.js version 20 or higher. Your current version (18.18.0) is too old.

### Update Node.js (Choose one method):

**Option 1: Using nvm (Recommended)**
```bash
# Install nvm if you don't have it
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.0/install.sh | bash

# Install and use Node.js 20
nvm install 20
nvm use 20
```

**Option 2: Download from nodejs.org**
- Visit https://nodejs.org/
- Download and install Node.js 20 LTS or higher

**Verify installation:**
```bash
node --version  # Should show v20.x.x or higher
```

---

## Publishing Steps

### Step 1: Create Publisher Account

1. Go to **https://marketplace.visualstudio.com/manage**
2. Sign in with your Microsoft account
3. Click **"Create Publisher"** or **"New Publisher"**
4. Fill in:
   - **Publisher ID**: `afshmini` (must match your package.json)
   - **Publisher Name**: Your display name
   - **Support URL**: (Optional) https://github.com/afshmini/cursor-code-review
5. Accept terms and create

### Step 2: Create Personal Access Token (PAT)

1. Go to **https://dev.azure.com**
2. Sign in with your Microsoft account
3. Click your **profile icon** → **Security** → **Personal Access Tokens**
4. Click **"New Token"**
5. Configure:
   - **Name**: "VS Code Marketplace"
   - **Organization**: "All accessible organizations"
   - **Expiration**: Your choice (e.g., 1 year)
   - **Scopes**: 
     - Select **"Custom defined"**
     - Under **Marketplace**, check **"Manage"**
6. Click **"Create"**
7. **⚠️ COPY THE TOKEN IMMEDIATELY** (you won't see it again!)

### Step 3: Login to Marketplace

```bash
# Make sure you're using Node.js 20+
node --version

# Login with your publisher ID
npx @vscode/vsce login afshmini
```

When prompted, paste your Personal Access Token.

### Step 4: Package and Publish

```bash
# Compile TypeScript
npm run compile

# Package the extension (creates .vsix file)
npm run package

# Publish to marketplace
npm run publish
```

Or use the commands directly:
```bash
npx @vscode/vsce package
npx @vscode/vsce publish
```

### Step 5: Verify Publication

After publishing, your extension will be available at:
**https://marketplace.visualstudio.com/items?itemName=afshmini.cursor-code-review**

---

## Installing in Cursor

Users can install your extension in Cursor:

1. Open Cursor
2. Press `Ctrl+Shift+X` (or `Cmd+Shift+X` on Mac) to open Extensions
3. Search for **"Cursor Code Review Assistant"**
4. Click **Install**

Or via command line:
```bash
cursor --install-extension afshmini.cursor-code-review
```

---

## Updating Your Extension

When you make changes:

1. **Update version** in `package.json`:
   ```json
   "version": "0.1.1"  // Increment: patch (0.1.0→0.1.1), minor (0.1.0→0.2.0), major (0.1.0→1.0.0)
   ```

2. **Compile and publish**:
   ```bash
   npm run compile
   npm run publish
   ```

---

## Icon

Your extension is already configured with an icon:
- ✅ `icon.png` exists in the root directory
- ✅ `package.json` references `icon.png`
- The icon will appear in the marketplace listing

**Note**: The icon should be 128x128 pixels PNG format for best results.

---

## Troubleshooting

### "File is not defined" error
- **Solution**: Update Node.js to version 20 or higher

### "Publisher not found"
- Make sure you created the publisher account with ID: `afshmini`
- Verify it matches exactly in `package.json`

### "Invalid Personal Access Token"
- Generate a new PAT with **"Manage"** scope under **Marketplace**
- Make sure the token hasn't expired

### "Extension name already exists"
- Change the `name` field in `package.json` to something unique
- Must be lowercase, letters, numbers, and hyphens only

---

## Summary

Your extension is already configured with:
- ✅ Publisher: `afshmini`
- ✅ Author: Afshmini (afshmini@gmail.com)
- ✅ Repository: https://github.com/afshmini/cursor-code-review
- ✅ Version: 0.1.0

**Next steps:**
1. Update Node.js to version 20+
2. Create publisher account at marketplace.visualstudio.com/manage
3. Create PAT at dev.azure.com
4. Run: `npx @vscode/vsce login afshmini`
5. Run: `npm run publish`

Good luck! 🚀

