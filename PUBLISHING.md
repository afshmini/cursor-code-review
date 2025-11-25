# Publishing Guide for Cursor Code Review Assistant

This guide will help you publish your extension to the VS Code Marketplace, which Cursor can access since it's based on VS Code.

## Prerequisites

1. **Microsoft Account**: You need a Microsoft account (or Azure DevOps account)
2. **Personal Access Token (PAT)**: Create a PAT with Marketplace management permissions
3. **Publisher Account**: Create a publisher account on the VS Code Marketplace

## Step 1: Create a Publisher Account

1. Go to [Visual Studio Marketplace](https://marketplace.visualstudio.com/manage)
2. Sign in with your Microsoft account
3. Click "Create Publisher" or "New Publisher"
4. Fill in:
   - **Publisher ID**: Choose a unique identifier (e.g., `your-username` or `your-company-name`)
   - **Publisher Name**: Your display name
   - **Support URL**: (Optional) Your support/contact URL
5. Accept the terms and create the publisher

## Step 2: Update package.json

Before publishing, update the following fields in `package.json`:

1. **Publisher**: Set `"publisher"` to your Publisher ID from Step 1
2. **Author**: Update with your name and email
3. **Repository**: Update the repository URL to your actual GitHub repository
4. **Icon**: (Optional) Add an `icon.png` file (128x128 pixels) in the root directory

Example:
```json
{
  "publisher": "your-publisher-id",
  "author": {
    "name": "Your Name",
    "email": "your.email@example.com"
  },
  "repository": {
    "type": "git",
    "url": "https://github.com/yourusername/cursor-code-review.git"
  }
}
```

## Step 3: Install vsce (VS Code Extension Manager)

```bash
npm install -g @vscode/vsce
```

Or use it locally (already added to devDependencies):
```bash
npm install
```

## Step 4: Create a Personal Access Token (PAT)

1. Go to [Azure DevOps](https://dev.azure.com)
2. Sign in with your Microsoft account
3. Click on your profile icon → **Security** → **Personal Access Tokens**
4. Click **New Token**
5. Configure:
   - **Name**: e.g., "VS Code Marketplace"
   - **Organization**: Select "All accessible organizations"
   - **Expiration**: Choose your preferred duration
   - **Scopes**: Select **Custom defined**
     - Under **Marketplace**, check **Manage**
6. Click **Create**
7. **Copy the token immediately** (you won't see it again!)

## Step 5: Package Your Extension

Test packaging your extension locally:

```bash
npm run package
```

This creates a `.vsix` file that you can:
- Test locally by installing it in VS Code/Cursor
- Share with others for testing
- Upload manually to the marketplace

To install locally for testing:
```bash
code --install-extension cursor-code-review-0.1.0.vsix
```

## Step 6: Publish to Marketplace

### Option A: Publish via Command Line (Recommended)

1. Login to the marketplace:
   ```bash
   vsce login <your-publisher-id>
   ```
   When prompted, enter your Personal Access Token.

2. Publish the extension:
   ```bash
   npm run publish
   ```
   Or:
   ```bash
   vsce publish
   ```

3. The extension will be published and available at:
   `https://marketplace.visualstudio.com/items?itemName=<publisher-id>.cursor-code-review`

### Option B: Manual Upload

1. Go to [Visual Studio Marketplace - Manage](https://marketplace.visualstudio.com/manage)
2. Click **New extension** → **Visual Studio Code**
3. Upload your `.vsix` file
4. Fill in the required information
5. Click **Upload**

## Step 7: Update Your Extension

When you make changes:

1. Update the version in `package.json` (follow [Semantic Versioning](https://semver.org/)):
   - **Patch** (0.1.0 → 0.1.1): Bug fixes
   - **Minor** (0.1.0 → 0.2.0): New features, backward compatible
   - **Major** (0.1.0 → 1.0.0): Breaking changes

2. Compile and package:
   ```bash
   npm run compile
   npm run package
   ```

3. Publish the update:
   ```bash
   npm run publish
   ```

## Step 8: Install in Cursor

Users can install your extension in Cursor:

1. Open Cursor
2. Go to Extensions (Ctrl+Shift+X / Cmd+Shift+X)
3. Search for "Cursor Code Review Assistant"
4. Click **Install**

Or via command line:
```bash
cursor --install-extension <publisher-id>.cursor-code-review
```

## Alternative: Share via GitHub

If you prefer not to publish to the marketplace, you can:

1. **Create a GitHub Release**:
   - Tag your release: `git tag v0.1.0`
   - Push the tag: `git push origin v0.1.0`
   - Create a release on GitHub and attach the `.vsix` file

2. **Install from VSIX**:
   Users can download the `.vsix` file and install it manually:
   ```bash
   code --install-extension cursor-code-review-0.1.0.vsix
   ```

## Troubleshooting

### "Extension name already exists"
- Change the `name` field in `package.json` to something unique
- The name must be lowercase and contain only letters, numbers, and hyphens

### "Publisher not found"
- Make sure you've created the publisher account
- Verify the publisher ID matches exactly in `package.json`

### "Invalid Personal Access Token"
- Generate a new PAT with **Manage** scope under **Marketplace**
- Make sure the token hasn't expired

### "Package validation failed"
- Run `vsce package` to see detailed error messages
- Check that all required fields in `package.json` are filled
- Ensure `main` points to the correct compiled file (`./out/extension.js`)

## Best Practices

1. **Versioning**: Always increment version before publishing updates
2. **Testing**: Test your extension thoroughly before publishing
3. **Documentation**: Keep README.md updated with clear instructions
4. **Changelog**: Consider adding a CHANGELOG.md file
5. **License**: Include a LICENSE file (MIT is recommended for open source)
6. **Icon**: Add a professional icon (128x128 PNG)
7. **Screenshots**: Add screenshots to your README for better visibility

## Resources

- [VS Code Extension Publishing Guide](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)
- [vsce Documentation](https://github.com/microsoft/vscode-vsce)
- [VS Code Marketplace](https://marketplace.visualstudio.com/)
- [Semantic Versioning](https://semver.org/)

---

**Note**: Since Cursor is based on VS Code, extensions published to the VS Code Marketplace should work in Cursor. However, if Cursor has its own marketplace in the future, you may need to publish there as well.

