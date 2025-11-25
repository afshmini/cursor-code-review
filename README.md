# Cursor Code Review Assistant

A powerful GUI plugin for Cursor that enables AI-powered code reviews by comparing source and destination branches. The plugin analyzes code changes, identifies bugs, issues, and suggestions, and provides actionable recommendations for improvements.

## Features

- 🎯 **Comprehensive Branch Comparison**: Uses proper git commands (`git fetch origin`, `git diff origin/branch1...origin/branch2`) to compare branches
- 📋 **High-Level Summary**: Automatically generates product impact and engineering approach summaries
- 🔍 **14 Evaluation Criteria**: Comprehensive analysis across:
  - Design & Architecture
  - Complexity & Maintainability
  - Functionality & Correctness
  - Readability & Naming
  - Best Practices & Patterns
  - Test Coverage & Quality
  - Standardization & Style
  - Documentation & Comments
  - Security & Compliance
  - Performance & Scalability
  - Observability & Logging
  - Accessibility & Internationalization
  - CI/CD & DevOps
  - AI-Assisted Code Review
- 🎯 **Prioritized Issues**: Issues categorized by severity (Critical, Major, Minor, Enhancement)
- 💡 **Actionable Fixes**: Each issue includes a specific fix recommendation
- ✨ **Highlights Section**: Positive findings and well-implemented patterns
- 📊 **Detailed Reports**: Beautiful GUI displaying comprehensive review results

## Installation

### Prerequisites

- Cursor editor (version 1.80.0 or higher)
- Node.js (v16 or higher)
- Git repository initialized in your workspace

### Setup

1. Clone or download this repository
2. Open the project in Cursor
3. Install dependencies:
   ```bash
   npm install
   ```
4. Compile the TypeScript code:
   ```bash
   npm run compile
   ```
5. Press `F5` to open a new Extension Development Host window
6. In the new window, open a Git repository workspace
7. Use the command palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and run "Start Code Review"

## Usage

### Starting a Code Review

1. **Via Command Palette**:
   - Press `Ctrl+Shift+P` (or `Cmd+Shift+P` on Mac)
   - Type "Start Code Review" and select it

2. **Via Source Control Panel**:
   - Open the Source Control panel
   - Click on the "Start Code Review" button in the navigation bar

### Review Process

1. **Select Branches**:
   - Choose the **Source Branch** (the branch you want to review)
   - Choose the **Destination Branch** (the branch to compare against, typically `main` or `master`)

2. **Start Review**:
   - Click the "Start Review" button
   - The plugin will fetch the differences between branches
   - AI analysis will begin automatically

3. **View Results**:
   - Review summary with statistics
   - Detailed file-by-file analysis
   - Expandable file sections showing all issues
   - Color-coded severity levels (Critical, High, Medium, Low)
   - Issue types: Bugs, Issues, Suggestions, Improvements

### Review Format

The plugin follows a comprehensive review format:

1. **High-Level Summary**
   - Product Impact: What the change delivers for users/customers
   - Engineering Approach: Key patterns, frameworks, and best practices

2. **Prioritized Issues** (grouped by severity)
   - **Critical**: Security vulnerabilities, hardcoded credentials, SQL injection risks, XSS vulnerabilities
   - **Major**: Missing error handling, null/undefined access, N+1 query patterns, test quality issues
   - **Minor**: Code complexity, code smells, missing documentation, style inconsistencies
   - **Enhancement**: Naming improvements, magic numbers, accessibility improvements, i18n support

3. **Highlights**
   - Positive findings and well-implemented patterns
   - Good practices observed in the code

Each issue includes:
- File path and line range
- Issue description
- Specific fix recommendation
- Category classification

## Features in Detail

### Automatic Detection

The plugin automatically detects:

- **Security Issues**: Hardcoded credentials, unsafe operations (eval, innerHTML)
- **Code Smells**: Console statements, commented code, large file changes
- **Best Practices**: Missing error handling, high complexity, TODO comments
- **Pattern Analysis**: Code complexity estimation, async/await patterns

### Review Scoring

Each file receives a score (0-100) based on:
- Number of issues found
- Severity of issues
- Overall code quality

### Export and Share

Review results are displayed in an interactive webview that can be:
- Expanded/collapsed by file
- Scrolled through for detailed analysis
- Used to navigate directly to problematic code

## Configuration

The plugin uses Cursor's built-in settings and doesn't require additional configuration. However, you can customize the review process by modifying the analysis rules in `src/codeReviewService.ts`.

## Development

### Project Structure

```
cursor-code-review/
├── src/
│   ├── extension.ts          # Main extension entry point
│   ├── codeReviewPanel.ts    # Webview panel and GUI
│   ├── gitService.ts         # Git operations
│   └── codeReviewService.ts  # Code analysis and review logic
├── package.json              # Extension manifest
├── tsconfig.json            # TypeScript configuration
└── README.md                # This file
```

### Building

```bash
# Compile TypeScript
npm run compile

# Watch mode for development
npm run watch
```

### Testing

1. Open the project in Cursor
2. Press `F5` to launch Extension Development Host
3. Test the plugin in the new window

## Troubleshooting

### "No workspace folder found"
- Ensure you have a workspace folder open in Cursor
- The plugin requires an active workspace with a Git repository

### "Failed to get branches"
- Verify that Git is initialized in your workspace
- Check that you have at least one branch
- Ensure Git is installed and accessible from the command line

### "No differences found"
- The selected branches might be identical
- Try selecting different branches
- Ensure both branches exist and have commits

### Review not starting
- Check the Output panel for error messages
- Verify that both branches are selected
- Ensure you have network access (for fetching remote branches)

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## License

MIT License - feel free to use this plugin in your projects.

## Future Enhancements

- [ ] Integration with Cursor's native AI API for more advanced analysis
- [ ] Export review results to markdown/JSON
- [ ] Custom review rules configuration
- [ ] Integration with CI/CD pipelines
- [ ] Support for pull request reviews
- [ ] Historical review tracking
- [ ] Team collaboration features

## Support

For issues, questions, or feature requests, please open an issue on the repository.

---

**Happy Code Reviewing! 🚀**



