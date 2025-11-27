import * as vscode from 'vscode';
import { GitService, BranchInfo } from './gitService';
import { CodeReviewService, ComprehensiveReviewResult } from './codeReviewService';

export class CodeReviewPanel {
    public static readonly viewType = 'cursorCodeReview';
    private static _instance: CodeReviewPanel | undefined;

    private readonly _panel: vscode.WebviewPanel;
    private readonly _extensionUri: vscode.Uri;
    private _disposables: vscode.Disposable[] = [];
    private _gitService: GitService;
    private _reviewService: CodeReviewService;

    public static createOrShow(extensionUri: vscode.Uri, gitService: GitService, reviewService: CodeReviewService) {
        const column = vscode.window.activeTextEditor
            ? vscode.window.activeTextEditor.viewColumn
            : undefined;

        // If we already have a panel, show it
        if (CodeReviewPanel._instance) {
            CodeReviewPanel._instance._panel.reveal(column);
            return;
        }

        // Otherwise, create a new panel
        const panel = vscode.window.createWebviewPanel(
            CodeReviewPanel.viewType,
            'Code Review Assistant',
            column || vscode.ViewColumn.One,
            {
                enableScripts: true,
                localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'media')],
                retainContextWhenHidden: true
            }
        );

        CodeReviewPanel._instance = new CodeReviewPanel(panel, extensionUri, gitService, reviewService);
    }

    public static revive(panel: vscode.WebviewPanel, extensionUri: vscode.Uri, gitService: GitService, reviewService: CodeReviewService) {
        CodeReviewPanel._instance = new CodeReviewPanel(panel, extensionUri, gitService, reviewService);
    }

    private constructor(panel: vscode.WebviewPanel, extensionUri: vscode.Uri, gitService: GitService, reviewService: CodeReviewService) {
        this._panel = panel;
        this._extensionUri = extensionUri;
        this._gitService = gitService;
        this._reviewService = reviewService;

        // Set the webview's initial html content
        this._update();

        // Listen for when the panel is disposed
        // This happens when the user closes the panel or when the panel is closed programmatically
        this._panel.onDidDispose(() => this.dispose(), null, this._disposables);

        // Handle messages from the webview
        this._panel.webview.onDidReceiveMessage(
            async message => {
                switch (message.command) {
                    case 'getBranches':
                        await this.handleGetBranches();
                        break;
                    case 'startReview':
                        await this.handleStartReview(message.sourceBranch, message.destinationBranch);
                        break;
                    case 'refresh':
                        await this.handleRefresh();
                        break;
                    case 'applyFix':
                        await this.handleApplyFix(message.issue);
                        break;
                    case 'switchBranch':
                        await this.handleSwitchBranch(message.branchName);
                        break;
                }
            },
            null,
            this._disposables
        );
    }

    private async handleGetBranches() {
        try {
            const branches = await this._gitService.getBranches();
            const currentBranch = await this._gitService.getCurrentBranch();
            this._panel.webview.postMessage({
                command: 'branchesLoaded',
                branches,
                currentBranch
            });
        } catch (error) {
            this._panel.webview.postMessage({
                command: 'error',
                message: `Failed to load branches: ${error}`
            });
        }
    }

    private async handleStartReview(sourceBranch: string, destinationBranch: string) {
        try {
            this._panel.webview.postMessage({
                command: 'reviewStarted'
            });

            const diffs = await this._gitService.getDiff(sourceBranch, destinationBranch);
            
            if (diffs.length === 0) {
                this._panel.webview.postMessage({
                    command: 'reviewComplete',
                    result: {
                        highLevelSummary: {
                            productImpact: 'No changes detected between the selected branches.',
                            engineeringApproach: 'No code changes to review.'
                        },
                        prioritizedIssues: {
                            critical: [],
                            major: [],
                            minor: [],
                            enhancement: []
                        },
                        highlights: { positiveFindings: [] },
                        stats: {
                            totalFiles: 0,
                            totalIssues: 0,
                            filesReviewed: 0
                        }
                    }
                });
                return;
            }

            const result = await this._reviewService.reviewCode(diffs, sourceBranch, destinationBranch);
            
            this._panel.webview.postMessage({
                command: 'reviewComplete',
                result
            });
        } catch (error) {
            this._panel.webview.postMessage({
                command: 'error',
                message: `Review failed: ${error}`
            });
        }
    }

    private async handleSwitchBranch(branchName: string) {
        try {
            const switched = await this._gitService.switchBranch(branchName);
            if (switched) {
                this._panel.webview.postMessage({
                    command: 'branchSwitched',
                    success: true,
                    branchName: branchName
                });
            } else {
                this._panel.webview.postMessage({
                    command: 'branchSwitched',
                    success: false,
                    message: `Failed to switch to branch: ${branchName}`
                });
            }
        } catch (error) {
            this._panel.webview.postMessage({
                command: 'branchSwitched',
                success: false,
                message: `Error switching branch: ${error}`
            });
        }
    }

    private async handleRefresh() {
        await this.handleGetBranches();
    }

    private async handleApplyFix(issue: any) {
        try {
            const workspaceFolders = vscode.workspace.workspaceFolders;
            if (!workspaceFolders || workspaceFolders.length === 0) {
                this._panel.webview.postMessage({
                    command: 'fixApplied',
                    success: false,
                    message: 'No workspace folder found'
                });
                return;
            }

            const workspaceRoot = workspaceFolders[0].uri.fsPath;
            const filePath = vscode.Uri.joinPath(workspaceFolders[0].uri, issue.file);
            
            // Check if file exists
            try {
                await vscode.workspace.fs.stat(filePath);
            } catch {
                this._panel.webview.postMessage({
                    command: 'fixApplied',
                    success: false,
                    message: `File not found: ${issue.file}`
                });
                return;
            }

            // Read the file
            const document = await vscode.workspace.openTextDocument(filePath);
            const fileContent = document.getText();
            const lines = fileContent.split('\n');

            // Helper function to check if two lines match
            const linesMatch = (line1: string, line2: string): boolean => {
                const l1 = line1.trim();
                const l2 = line2.trim();
                // Exact match
                if (l1 === l2) return true;
                // One contains the other (for partial matches)
                if (l1.length > 0 && l2.length > 0) {
                    if (l1.includes(l2) || l2.includes(l1)) return true;
                }
                // Check if they share significant tokens (for code with different formatting)
                const tokens1 = l1.split(/\s+/).filter(t => t.length > 2);
                const tokens2 = l2.split(/\s+/).filter(t => t.length > 2);
                if (tokens1.length > 0 && tokens2.length > 0) {
                    const commonTokens = tokens1.filter(t => tokens2.includes(t));
                    if (commonTokens.length >= Math.min(tokens1.length, tokens2.length) * 0.7) {
                        return true;
                    }
                }
                return false;
            };

            // Find the target line by matching code content (more reliable than line numbers)
            let targetLine = -1;
            
            // First, try to find the line by matching the beforeCode or originalLine
            if (issue.beforeCode) {
                const beforeCodeTrimmed = issue.beforeCode.trim();
                // Search around the reported line number first (within ±20 lines)
                const reportedLine = issue.lineNumber ? issue.lineNumber - 1 : -1;
                const searchStart = Math.max(0, reportedLine - 20);
                const searchEnd = Math.min(lines.length, reportedLine + 20);
                
                // First try exact area around reported line
                for (let i = searchStart; i < searchEnd; i++) {
                    if (linesMatch(lines[i], beforeCodeTrimmed)) {
                        targetLine = i;
                        break;
                    }
                }
                
                // If not found, search the entire file
                if (targetLine === -1) {
                    for (let i = 0; i < lines.length; i++) {
                        if (linesMatch(lines[i], beforeCodeTrimmed)) {
                            targetLine = i;
                            break;
                        }
                    }
                }
            } else if (issue.originalLine) {
                const originalLineTrimmed = issue.originalLine.trim();
                const reportedLine = issue.lineNumber ? issue.lineNumber - 1 : -1;
                const searchStart = Math.max(0, reportedLine - 20);
                const searchEnd = Math.min(lines.length, reportedLine + 20);
                
                for (let i = searchStart; i < searchEnd; i++) {
                    if (linesMatch(lines[i], originalLineTrimmed)) {
                        targetLine = i;
                        break;
                    }
                }
                
                if (targetLine === -1) {
                    for (let i = 0; i < lines.length; i++) {
                        if (linesMatch(lines[i], originalLineTrimmed)) {
                            targetLine = i;
                            break;
                        }
                    }
                }
            }
            
            // Fallback to line number if content matching failed
            if (targetLine === -1) {
                if (issue.lineRange) {
                    const rangeMatch = issue.lineRange.match(/^(\d+)(?:-(\d+))?$/);
                    if (rangeMatch) {
                        targetLine = parseInt(rangeMatch[1], 10) - 1; // Convert to 0-based index
                    }
                } else if (issue.lineNumber) {
                    targetLine = issue.lineNumber - 1;
                }
            }

            if (targetLine < 0 || targetLine >= lines.length) {
                this._panel.webview.postMessage({
                    command: 'fixApplied',
                    success: false,
                    message: `Could not find the target line in file. Line number: ${issue.lineRange || issue.lineNumber}, File: ${issue.file}`
                });
                return;
            }

            // Find and replace the code
            const originalLine = lines[targetLine];
            let replacement = issue.fullLineAfter || issue.afterCode;
            
            // Check if replacement is multi-line
            const replacementLines = replacement.split('\n');
            const isMultiLine = replacementLines.length > 1;

            // If we have fullLineAfter, use it directly (it already has the full line context)
            if (issue.fullLineAfter && !isMultiLine) {
                // Preserve indentation from original line
                const indent = originalLine.match(/^(\s*)/)?.[1] || '';
                const fullLineAfter = issue.fullLineAfter.trim();
                // If the fullLineAfter doesn't start with whitespace, add the original indentation
                if (!fullLineAfter.match(/^\s/)) {
                    lines[targetLine] = indent + fullLineAfter;
                } else {
                    lines[targetLine] = fullLineAfter;
                }
            } else if (issue.beforeCode && !isMultiLine) {
                // Single-line replacement
                const beforeCodeTrimmed = issue.beforeCode.trim();
                const lineTrimmed = originalLine.trim();
                
                if (lineTrimmed.includes(beforeCodeTrimmed)) {
                    // Replace the matched part, preserving indentation
                    const indent = originalLine.match(/^(\s*)/)?.[1] || '';
                    lines[targetLine] = originalLine.replace(beforeCodeTrimmed, replacement.trim());
                } else {
                    // Try to find similar code in the line
                    const beforeWords = beforeCodeTrimmed.split(/\s+/);
                    if (beforeWords.length > 0 && lineTrimmed.includes(beforeWords[0])) {
                        // Replace the entire line if it contains key parts
                        const indent = originalLine.match(/^(\s*)/)?.[1] || '';
                        lines[targetLine] = indent + replacement.trim();
                    } else {
                        // Fallback: replace the entire line
                        const indent = originalLine.match(/^(\s*)/)?.[1] || '';
                        lines[targetLine] = indent + replacement.trim();
                    }
                }
            } else if (isMultiLine) {
                // Multi-line replacement (e.g., try-catch blocks)
                const indent = originalLine.match(/^(\s*)/)?.[1] || '';
                const indentedReplacement = replacementLines.map((line: string, idx: number) => {
                    if (idx === 0) {
                        return indent + line.trim();
                    }
                    return indent + line.trim();
                }).join('\n');
                
                // Replace the line with multi-line code
                lines[targetLine] = indentedReplacement;
            } else {
                // If no beforeCode, replace the entire line
                const indent = originalLine.match(/^(\s*)/)?.[1] || '';
                lines[targetLine] = indent + replacement.trim();
            }

            // Write the file
            const newContent = lines.join('\n');
            const edit = new vscode.WorkspaceEdit();
            const range = new vscode.Range(
                new vscode.Position(0, 0),
                document.positionAt(fileContent.length)
            );
            edit.replace(filePath, range, newContent);
            
            const applied = await vscode.workspace.applyEdit(edit);
            
            if (applied) {
                // Save the file
                await document.save();
                
                this._panel.webview.postMessage({
                    command: 'fixApplied',
                    success: true,
                    message: `Fix applied successfully to ${issue.file}`
                });

                vscode.window.showInformationMessage(`Fix applied to ${issue.file} at line ${targetLine + 1}`);
            } else {
                this._panel.webview.postMessage({
                    command: 'fixApplied',
                    success: false,
                    message: 'Failed to apply edit'
                });
            }
        } catch (error) {
            this._panel.webview.postMessage({
                command: 'fixApplied',
                success: false,
                message: `Error applying fix: ${error}`
            });
            vscode.window.showErrorMessage(`Failed to apply fix: ${error}`);
        }
    }

    public dispose() {
        CodeReviewPanel._instance = undefined;

        // Clean up our resources
        this._panel.dispose();

        while (this._disposables.length) {
            const x = this._disposables.pop();
            if (x) {
                x.dispose();
            }
        }
    }

    private _update() {
        const webview = this._panel.webview;
        this._panel.webview.html = this._getHtmlForWebview(webview);
    }

    private _getHtmlForWebview(webview: vscode.Webview) {
        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Code Review Assistant</title>
    <style>
        * {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
        }

        body {
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
            color: var(--vscode-foreground);
            background-color: var(--vscode-editor-background);
            padding: 24px;
            line-height: 1.6;
        }

        .container {
            max-width: 1200px;
            margin: 0 auto;
        }

        h1 {
            color: var(--vscode-textLink-foreground);
            margin-bottom: 24px;
            border-bottom: 2px solid var(--vscode-panel-border);
            padding-bottom: 12px;
            font-size: 24px;
            font-weight: 700;
        }

        h2 {
            font-size: 18px;
            font-weight: 600;
            margin-bottom: 16px;
            color: var(--vscode-foreground);
        }

        .section {
            background-color: var(--vscode-editor-background);
            border: 1px solid var(--vscode-panel-border);
            border-radius: 8px;
            padding: 24px;
            margin-bottom: 24px;
            box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
        }

        .form-group {
            margin-bottom: 15px;
        }

        .branch-selects-container {
            display: flex;
            gap: 15px;
            margin-bottom: 15px;
        }

        .branch-selects-container .form-group {
            flex: 1;
            margin-bottom: 0;
        }

        label {
            display: block;
            margin-bottom: 5px;
            font-weight: 600;
            color: var(--vscode-foreground);
        }

        select, button, textarea {
            width: 100%;
            padding: 10px 14px;
            font-size: var(--vscode-font-size);
            border: 1px solid var(--vscode-input-border);
            background-color: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border-radius: 6px;
            font-family: var(--vscode-font-family);
            transition: all 0.2s ease;
        }

        textarea {
            resize: vertical;
            min-height: 60px;
        }

        textarea:focus {
            outline: 1px solid var(--vscode-focusBorder);
        }

        select:focus {
            outline: 1px solid var(--vscode-focusBorder);
        }

        button {
            background-color: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            cursor: pointer;
            font-weight: 600;
            margin-top: 12px;
            transition: all 0.2s ease;
            box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
        }

        button:hover:not(:disabled) {
            opacity: 0.9;
            transform: translateY(-1px);
            box-shadow: 0 4px 6px rgba(0, 0, 0, 0.15);
        }

        button:active:not(:disabled) {
            transform: translateY(0);
            box-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);
        }

        button:disabled {
            opacity: 0.5;
            cursor: not-allowed;
            transform: none;
        }

        button.secondary {
            background-color: var(--vscode-button-secondaryBackground);
            color: var(--vscode-button-secondaryForeground);
        }

        .loading {
            text-align: center;
            padding: 20px;
            color: var(--vscode-descriptionForeground);
        }

        .spinner {
            border: 3px solid var(--vscode-panel-border);
            border-top: 3px solid var(--vscode-textLink-foreground);
            border-radius: 50%;
            width: 40px;
            height: 40px;
            animation: spin 1s linear infinite;
            margin: 20px auto;
        }

        @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
        }

        .results {
            display: none;
        }

        .results.show {
            display: block;
        }

        .stats {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
            gap: 15px;
            margin-bottom: 20px;
        }

        .stat-card {
            background-color: var(--vscode-editor-background);
            border: 1px solid var(--vscode-panel-border);
            border-radius: 8px;
            padding: 18px;
            text-align: center;
            transition: transform 0.2s ease, box-shadow 0.2s ease;
        }

        .stat-card:hover {
            transform: translateY(-2px);
            box-shadow: 0 4px 8px rgba(0, 0, 0, 0.1);
        }

        .stat-value {
            font-size: 24px;
            font-weight: bold;
            color: var(--vscode-textLink-foreground);
        }

        .stat-label {
            font-size: 12px;
            color: var(--vscode-descriptionForeground);
            margin-top: 5px;
        }

        .file-review {
            margin-bottom: 30px;
            border: 1px solid var(--vscode-panel-border);
            border-radius: 8px;
            overflow: hidden;
            box-shadow: 0 2px 4px rgba(0, 0, 0, 0.05);
        }

        .file-header {
            background-color: var(--vscode-list-hoverBackground);
            padding: 15px;
            font-weight: 600;
            cursor: pointer;
            display: flex;
            justify-content: space-between;
            align-items: center;
        }

        .file-header:hover {
            background-color: var(--vscode-list-activeSelectionBackground);
        }

        .file-content {
            padding: 15px;
            display: none;
        }

        .file-content.expanded {
            display: block;
        }

        .summary {
            background-color: var(--vscode-textBlockQuote-background);
            border-left: 3px solid var(--vscode-textLink-foreground);
            padding: 10px;
            margin-bottom: 15px;
            white-space: pre-wrap;
            font-family: var(--vscode-editor-font-family);
            font-size: 12px;
        }

        .issue {
            margin-bottom: 15px;
            padding: 12px;
            border-left: 4px solid;
            background-color: var(--vscode-editor-background);
            border-radius: 4px;
        }

        .issue.critical {
            border-left-color: #f44336;
        }

        .issue.high {
            border-left-color: #ff9800;
        }

        .issue.medium {
            border-left-color: #ffc107;
        }

        .issue.low {
            border-left-color: #4caf50;
        }

        .issue.major {
            border-left-color: #ff9800;
        }

        .issue.minor {
            border-left-color: #ffc107;
        }

        .issue.enhancement {
            border-left-color: #2196f3;
        }

        .high-level-summary {
            background-color: var(--vscode-textBlockQuote-background);
            border-left: 4px solid var(--vscode-textLink-foreground);
            padding: 18px;
            margin-bottom: 20px;
            border-radius: 6px;
        }

        .summary-item {
            margin-bottom: 10px;
        }

        .summary-label {
            font-weight: 600;
            color: var(--vscode-textLink-foreground);
            margin-bottom: 5px;
        }

        .prioritized-issues {
            margin-top: 20px;
        }

        .severity-section {
            margin-bottom: 25px;
        }

        .severity-title {
            font-size: 18px;
            font-weight: 600;
            margin-bottom: 15px;
            padding-bottom: 8px;
            border-bottom: 2px solid var(--vscode-panel-border);
        }

        .severity-title.critical {
            color: #f44336;
        }

        .severity-title.major {
            color: #ff9800;
        }

        .severity-title.minor {
            color: #ffc107;
        }

        .severity-title.enhancement {
            color: #2196f3;
        }

        .issue-item {
            margin-bottom: 20px;
            padding: 16px;
            background-color: var(--vscode-editor-background);
            border-left: 4px solid;
            border-radius: 8px;
            box-shadow: 0 2px 4px rgba(0, 0, 0, 0.05);
            transition: box-shadow 0.2s ease;
        }

        .issue-item:hover {
            box-shadow: 0 4px 8px rgba(0, 0, 0, 0.1);
        }

        .issue-item.critical {
            border-left-color: #f44336;
        }

        .issue-item.major {
            border-left-color: #ff9800;
        }

        .issue-item.minor {
            border-left-color: #ffc107;
        }

        .issue-item.enhancement {
            border-left-color: #2196f3;
        }

        .issue-file {
            font-weight: 600;
            color: var(--vscode-textLink-foreground);
            margin-bottom: 8px;
        }

        .issue-text {
            margin-bottom: 8px;
            color: var(--vscode-foreground);
        }

        .fix-text {
            padding: 12px;
            background-color: var(--vscode-textBlockQuote-background);
            border-left: 3px solid var(--vscode-textLink-foreground);
            margin-top: 12px;
            font-size: 12px;
            border-radius: 4px;
        }

        .code-comparison {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 16px;
            margin: 16px 0;
        }

        @media (max-width: 800px) {
            .code-comparison {
                grid-template-columns: 1fr;
            }
        }

        .code-before, .code-after {
            border-radius: 8px;
            overflow: hidden;
            box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
        }

        .code-before-header, .code-after-header {
            padding: 8px 12px;
            font-weight: 600;
            font-size: 12px;
            text-transform: uppercase;
        }

        .code-before-header {
            background-color: #f44336;
            color: white;
        }

        .code-after-header {
            background-color: #4caf50;
            color: white;
        }

        .code-before-content, .code-after-content {
            background-color: var(--vscode-textCodeBlock-background);
            border: 1px solid var(--vscode-panel-border);
            padding: 14px;
            font-family: var(--vscode-editor-font-family);
            font-size: 12px;
            overflow-x: auto;
            white-space: pre-wrap;
            word-break: break-all;
            position: relative;
        }

        .code-before-content {
            border-left: 3px solid #f44336;
        }

        .code-after-content {
            border-left: 3px solid #4caf50;
        }

        .code-highlight {
            background-color: #4caf50;
            color: white;
            padding: 2px 4px;
            border-radius: 3px;
            font-weight: 600;
        }

        .code-highlight-before {
            background-color: #f44336;
            color: white;
            padding: 2px 4px;
            border-radius: 3px;
            font-weight: 600;
        }

        .full-line-code {
            font-family: var(--vscode-editor-font-family);
            font-size: 12px;
            white-space: pre-wrap;
            word-break: break-all;
        }

        .code-after-wrapper {
            position: relative;
        }

        .apply-fix-button {
            margin-top: 10px;
            padding: 4px 10px;
            background-color: #4caf50;
            color: white;
            border: none;
            border-radius: 4px;
            cursor: pointer;
            font-size: 10px;
            font-weight: 600;
            text-transform: uppercase;
            transition: all 0.2s ease;
            width: auto;
            display: inline-block;
            box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
        }

        .apply-fix-button:hover:not(:disabled) {
            background-color: #45a049;
            transform: translateY(-1px);
            box-shadow: 0 2px 4px rgba(0, 0, 0, 0.25);
        }

        .apply-fix-button:active:not(:disabled) {
            background-color: #3d8b40;
            transform: translateY(0);
        }

        .apply-fix-button:disabled {
            background-color: #cccccc;
            cursor: not-allowed;
            transform: none;
        }

        .apply-fix-button.applying {
            background-color: #ff9800;
        }

        .apply-fix-button.success {
            background-color: #4caf50;
        }

        .code-after-header {
            position: relative;
        }

        .code-button-container {
            display: flex;
            justify-content: flex-end;
            padding-top: 8px;
            margin-top: 8px;
            border-top: 1px solid var(--vscode-panel-border);
        }

        .branch-search-input {
            width: 100%;
            padding: 2px 6px;
            margin-bottom: 4px;
            font-size: 11px;
            border: 1px solid var(--vscode-input-border);
            background-color: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
            border-radius: 2px;
            height: 20px;
            box-sizing: border-box;
            line-height: 16px;
        }

        .branch-search-input:focus {
            outline: 1px solid var(--vscode-focusBorder);
        }

        .branch-select {
            width: 100%;
            padding: 8px 12px;
            background-color: var(--vscode-dropdown-background);
            color: var(--vscode-dropdown-foreground);
            border: 1px solid var(--vscode-dropdown-border);
            border-radius: 2px;
            font-size: 13px;
            cursor: pointer;
        }

        .branch-select:focus {
            outline: 1px solid var(--vscode-focusBorder);
        }

        .branch-select option {
            padding: 5px;
        }

        .highlights {
            background-color: var(--vscode-textBlockQuote-background);
            border-left: 4px solid #4caf50;
            padding: 18px;
            margin-top: 20px;
            border-radius: 6px;
        }

        .highlights-title {
            font-weight: 600;
            color: #4caf50;
            margin-bottom: 10px;
        }

        .highlights-list {
            list-style: none;
            padding: 0;
        }

        .highlights-list li {
            padding: 5px 0;
            padding-left: 20px;
            position: relative;
        }

        .highlights-list li:before {
            content: "✓";
            position: absolute;
            left: 0;
            color: #4caf50;
            font-weight: bold;
        }

        .issue-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 8px;
        }

        .issue-title {
            font-weight: 600;
            font-size: 14px;
        }

        .issue-badge {
            padding: 2px 8px;
            border-radius: 12px;
            font-size: 11px;
            font-weight: 600;
            text-transform: uppercase;
        }

        .badge-bug {
            background-color: #f44336;
            color: white;
        }

        .badge-issue {
            background-color: #ff9800;
            color: white;
        }

        .badge-suggestion {
            background-color: #2196f3;
            color: white;
        }

        .badge-improvement {
            background-color: #4caf50;
            color: white;
        }

        .issue-description {
            color: var(--vscode-descriptionForeground);
            margin-bottom: 8px;
        }

        .code-snippet {
            background-color: var(--vscode-textCodeBlock-background);
            border: 1px solid var(--vscode-panel-border);
            border-radius: 4px;
            padding: 10px;
            margin: 8px 0;
            font-family: var(--vscode-editor-font-family);
            font-size: 12px;
            overflow-x: auto;
        }

        .recommendation {
            margin-top: 8px;
            padding: 8px;
            background-color: var(--vscode-textBlockQuote-background);
            border-left: 3px solid var(--vscode-textLink-foreground);
            font-size: 12px;
        }

        .error {
            background-color: var(--vscode-inputValidation-errorBackground);
            border: 1px solid var(--vscode-inputValidation-errorBorder);
            color: var(--vscode-inputValidation-errorForeground);
            padding: 15px;
            border-radius: 4px;
            margin-bottom: 20px;
        }

        .empty-state {
            text-align: center;
            padding: 40px;
            color: var(--vscode-descriptionForeground);
        }

        .icon {
            display: inline-block;
            margin-right: 5px;
        }

        .confirmation-dialog {
            position: fixed;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            background-color: var(--vscode-editor-background);
            border: 2px solid var(--vscode-panel-border);
            border-radius: 8px;
            padding: 20px;
            z-index: 1000;
            min-width: 400px;
            max-width: 500px;
            box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
        }

        .confirmation-dialog h3 {
            margin-top: 0;
            margin-bottom: 15px;
            color: var(--vscode-foreground);
        }

        .confirmation-dialog p {
            margin-bottom: 20px;
            color: var(--vscode-descriptionForeground);
            line-height: 1.5;
        }

        .confirmation-buttons {
            display: flex;
            gap: 10px;
            justify-content: flex-end;
        }

        .confirmation-buttons button {
            width: auto;
            min-width: 80px;
            padding: 8px 16px;
        }

        .confirmation-buttons button.primary {
            background-color: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
        }

        .confirmation-buttons button.secondary {
            background-color: var(--vscode-button-secondaryBackground);
            color: var(--vscode-button-secondaryForeground);
        }

        .overlay {
            position: fixed;
            top: 0;
            left: 0;
            right: 0;
            bottom: 0;
            background-color: rgba(0, 0, 0, 0.5);
            z-index: 999;
        }
    </style>
</head>
<body>
    <div class="container">
        <h1>🔍 Code Review Assistant</h1>
        
        <div class="section">
            <h2>Branch Selection</h2>
            <div class="branch-selects-container">
                <div class="form-group">
                    <label for="sourceBranch">Source Branch:</label>
                    <input type="text" id="sourceBranchSearch" class="branch-search-input" placeholder="Search..." />
                    <select id="sourceBranch" class="branch-select" size="10">
                        <option value="">Loading branches...</option>
                    </select>
                </div>
                <div class="form-group">
                    <label for="destinationBranch">Destination Branch:</label>
                    <input type="text" id="destinationBranchSearch" class="branch-search-input" placeholder="Search..." />
                    <select id="destinationBranch" class="branch-select" size="10">
                        <option value="">Loading branches...</option>
                    </select>
                </div>
            </div>
            <button id="startReview" disabled>Start Review</button>
            <button id="refreshBranches" class="secondary">Refresh Branches</button>
        </div>

        <div id="loading" class="loading" style="display: none;">
            <div class="spinner"></div>
            <p>Analyzing code changes...</p>
        </div>

        <div id="error" class="error" style="display: none;"></div>

        <div id="confirmationOverlay" class="overlay" style="display: none;"></div>
        <div id="confirmationDialog" class="confirmation-dialog" style="display: none;">
            <h3>Switch Branch?</h3>
            <p id="confirmationMessage"></p>
            <div class="confirmation-buttons">
                <button id="confirmSwitch" class="primary">Yes, Switch</button>
                <button id="cancelSwitch" class="secondary">Cancel</button>
            </div>
        </div>

        <div id="results" class="results">
            <div class="section">
                <h2>High-Level Summary</h2>
                <div id="highLevelSummary"></div>
            </div>

            <div class="section">
                <h2>Review Statistics</h2>
                <div id="stats" class="stats"></div>
            </div>

            <div class="section">
                <h2>Prioritized Issues</h2>
                <div id="prioritizedIssues"></div>
            </div>

            <div class="section">
                <h2>Highlights</h2>
                <div id="highlights"></div>
            </div>
        </div>
    </div>

    <script>
        const vscode = acquireVsCodeApi();
        
        let branches = [];
        let currentBranch = null;

        // DOM elements
        const sourceBranchSelect = document.getElementById('sourceBranch');
        const destinationBranchSelect = document.getElementById('destinationBranch');
        const sourceBranchSearch = document.getElementById('sourceBranchSearch');
        const destinationBranchSearch = document.getElementById('destinationBranchSearch');
        const startReviewBtn = document.getElementById('startReview');
        const refreshBranchesBtn = document.getElementById('refreshBranches');
        const loadingDiv = document.getElementById('loading');
        const errorDiv = document.getElementById('error');
        const resultsDiv = document.getElementById('results');
        const statsDiv = document.getElementById('stats');
        const highLevelSummaryDiv = document.getElementById('highLevelSummary');
        const prioritizedIssuesDiv = document.getElementById('prioritizedIssues');
        const highlightsDiv = document.getElementById('highlights');
        const confirmationOverlay = document.getElementById('confirmationOverlay');
        const confirmationDialog = document.getElementById('confirmationDialog');
        const confirmationMessage = document.getElementById('confirmationMessage');
        const confirmSwitchBtn = document.getElementById('confirmSwitch');
        const cancelSwitchBtn = document.getElementById('cancelSwitch');

        let allBranches = [];
        let pendingBranchSwitch = null;

        // Request branches on load
        vscode.postMessage({ command: 'getBranches' });

        // Event listeners
        startReviewBtn.addEventListener('click', () => {
            const sourceBranch = sourceBranchSelect.value;
            const destinationBranch = destinationBranchSelect.value;
            
            if (!sourceBranch || !destinationBranch) {
                showError('Please select both source and destination branches');
                return;
            }

            if (sourceBranch === destinationBranch) {
                showError('Source and destination branches must be different');
                return;
            }

            startReview(sourceBranch, destinationBranch);
        });

        refreshBranchesBtn.addEventListener('click', () => {
            vscode.postMessage({ command: 'refresh' });
        });

        // Handle source branch selection with confirmation
        sourceBranchSelect.addEventListener('change', (e) => {
            const selectedBranch = e.target.value;
            if (!selectedBranch) {
                updateStartReviewButton();
                return;
            }

            // Check if we need to switch branches
            if (currentBranch && selectedBranch !== currentBranch) {
                showBranchSwitchConfirmation(selectedBranch);
            } else {
                updateStartReviewButton();
            }
        });

        // Handle destination branch selection
        destinationBranchSelect.addEventListener('change', () => {
            updateStartReviewButton();
        });

        // Close confirmation dialog when clicking overlay
        confirmationOverlay.addEventListener('click', () => {
            sourceBranchSelect.value = currentBranch || '';
            hideConfirmationDialog();
            pendingBranchSwitch = null;
            updateStartReviewButton();
        });

        // Confirmation dialog handlers
        confirmSwitchBtn.addEventListener('click', () => {
            if (pendingBranchSwitch) {
                vscode.postMessage({ 
                    command: 'switchBranch', 
                    branchName: pendingBranchSwitch 
                });
                hideConfirmationDialog();
                pendingBranchSwitch = null;
            }
        });

        cancelSwitchBtn.addEventListener('click', () => {
            // Reset to current branch
            sourceBranchSelect.value = currentBranch || '';
            hideConfirmationDialog();
            pendingBranchSwitch = null;
            updateStartReviewButton();
        });

        function showBranchSwitchConfirmation(branchName) {
            pendingBranchSwitch = branchName;
            confirmationMessage.textContent = 'The current branch will change to "' + branchName + '". Are you okay with this?';
            confirmationOverlay.style.display = 'block';
            confirmationDialog.style.display = 'block';
        }

        function hideConfirmationDialog() {
            confirmationOverlay.style.display = 'none';
            confirmationDialog.style.display = 'none';
        }

        // Search functionality for branch selects
        sourceBranchSearch.addEventListener('input', (e) => {
            filterBranchesInSelect(sourceBranchSelect, e.target.value);
        });

        destinationBranchSearch.addEventListener('input', (e) => {
            filterBranchesInSelect(destinationBranchSelect, e.target.value);
        });

        function filterBranchesInSelect(selectElement, searchTerm) {
            const options = Array.from(selectElement.options);
            const searchLower = searchTerm.toLowerCase();
            
            options.forEach(option => {
                if (option.value === '') {
                    option.style.display = 'block';
                    return;
                }
                const text = option.textContent.toLowerCase();
                option.style.display = text.includes(searchLower) ? 'block' : 'none';
            });
        }

        // Handle messages from extension
        window.addEventListener('message', event => {
            const message = event.data;
            
            switch (message.command) {
                case 'branchesLoaded':
                    branches = message.branches;
                    currentBranch = message.currentBranch;
                    populateBranches();
                    break;
                case 'reviewStarted':
                    showLoading();
                    break;
                case 'reviewComplete':
                    hideLoading();
                    displayResults(message.result);
                    break;
                case 'error':
                    hideLoading();
                    showError(message.message);
                    break;
                case 'branchSwitched':
                    if (message.success) {
                        currentBranch = message.branchName;
                        updateStartReviewButton();
                        vscode.postMessage({ command: 'getBranches' }); // Refresh branch list
                    } else {
                        showError(message.message || 'Failed to switch branch');
                        sourceBranchSelect.value = currentBranch || '';
                        updateStartReviewButton();
                    }
                    break;
                case 'fixApplied':
                    handleFixApplied(message.success, message.message, message.issueId);
                    break;
            }
        });

        function attachApplyButtonListeners() {
            document.querySelectorAll('.apply-fix-button').forEach(button => {
                button.addEventListener('click', (e) => {
                    try {
                        const issueDataStr = button.getAttribute('data-issue');
                        if (!issueDataStr) {
                            showError('Issue data not found');
                            return;
                        }
                        const issueData = JSON.parse(issueDataStr);
                        const buttonId = button.id;
                        
                        // Disable button and show loading state
                        button.disabled = true;
                        button.classList.add('applying');
                        button.textContent = 'Applying...';
                        
                        // Send apply request
                        vscode.postMessage({
                            command: 'applyFix',
                            issue: issueData,
                            issueId: buttonId
                        });
                    } catch (error) {
                        showError('Failed to parse issue data: ' + error);
                    }
                });
            });
        }

        function handleFixApplied(success, message, issueId) {
            const button = document.getElementById(issueId);
            if (button) {
                if (success) {
                    button.classList.remove('applying');
                    button.classList.add('success');
                    button.textContent = 'Applied ✓';
                    button.disabled = true;
                    
                    // Show success message
                    setTimeout(() => {
                        button.style.display = 'none';
                    }, 2000);
                } else {
                    button.classList.remove('applying');
                    button.disabled = false;
                    button.textContent = 'Apply';
                    showError(message);
                }
            }
        }

        function populateBranches() {
            allBranches = branches;
            sourceBranchSelect.innerHTML = '<option value="">Select source branch...</option>';
            destinationBranchSelect.innerHTML = '<option value="">Select destination branch...</option>';

            branches.forEach(branch => {
                const option1 = document.createElement('option');
                option1.value = branch.name;
                option1.textContent = branch.name + (branch.current ? ' (current)' : '');
                sourceBranchSelect.appendChild(option1);

                const option2 = document.createElement('option');
                option2.value = branch.name;
                option2.textContent = branch.name + (branch.current ? ' (current)' : '');
                destinationBranchSelect.appendChild(option2);
            });

            // Set default destination to current branch if available
            if (currentBranch) {
                destinationBranchSelect.value = currentBranch;
            }

            // Clear search filters
            sourceBranchSearch.value = '';
            destinationBranchSearch.value = '';

            updateStartReviewButton();
        }

        function updateStartReviewButton() {
            const sourceBranch = sourceBranchSelect.value;
            const destinationBranch = destinationBranchSelect.value;
            // Enable button only if both branches are selected, different, and no pending branch switch
            startReviewBtn.disabled = !sourceBranch || !destinationBranch || 
                                     sourceBranch === destinationBranch || 
                                     pendingBranchSwitch !== null;
        }

        function startReview(sourceBranch, destinationBranch) {
            vscode.postMessage({
                command: 'startReview',
                sourceBranch,
                destinationBranch
            });
        }

        function showLoading() {
            loadingDiv.style.display = 'block';
            errorDiv.style.display = 'none';
            resultsDiv.classList.remove('show');
        }

        function hideLoading() {
            loadingDiv.style.display = 'none';
        }

        function showError(message) {
            errorDiv.textContent = message;
            errorDiv.style.display = 'block';
            resultsDiv.classList.remove('show');
        }

        function displayResults(result) {
            errorDiv.style.display = 'none';
            resultsDiv.classList.add('show');

            if (!result) {
                highLevelSummaryDiv.innerHTML = '<div class="empty-state">No review data available.</div>';
                return;
            }

            // Display high-level summary
            if (result.highLevelSummary) {
                highLevelSummaryDiv.innerHTML = \`
                    <div class="high-level-summary">
                        <div class="summary-item">
                            <div class="summary-label">Product Impact:</div>
                            <div>\${escapeHtml(result.highLevelSummary.productImpact)}</div>
                        </div>
                        <div class="summary-item">
                            <div class="summary-label">Engineering Approach:</div>
                            <div>\${escapeHtml(result.highLevelSummary.engineeringApproach)}</div>
                        </div>
                    </div>
                \`;
            }

            // Display stats
            if (result.stats) {
                const stats = result.stats;
                const criticalCount = result.prioritizedIssues?.critical?.length || 0;
                const majorCount = result.prioritizedIssues?.major?.length || 0;
                const minorCount = result.prioritizedIssues?.minor?.length || 0;
                const enhancementCount = result.prioritizedIssues?.enhancement?.length || 0;

                statsDiv.innerHTML = \`
                    <div class="stat-card">
                        <div class="stat-value">\${stats.filesReviewed || 0}</div>
                        <div class="stat-label">Files Reviewed</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-value">\${stats.totalIssues || 0}</div>
                        <div class="stat-label">Total Issues</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-value" style="color: #f44336;">\${criticalCount}</div>
                        <div class="stat-label">Critical</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-value" style="color: #ff9800;">\${majorCount}</div>
                        <div class="stat-label">Major</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-value" style="color: #ffc107;">\${minorCount}</div>
                        <div class="stat-label">Minor</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-value" style="color: #2196f3;">\${enhancementCount}</div>
                        <div class="stat-label">Enhancement</div>
                    </div>
                \`;
            }

            // Display prioritized issues
            if (result.prioritizedIssues) {
                const issues = result.prioritizedIssues;
                let issuesHtml = '';

                let issueCounter = 0;

                // Critical issues
                if (issues.critical && issues.critical.length > 0) {
                    issuesHtml += \`
                        <div class="severity-section">
                            <div class="severity-title critical">Critical</div>
                            \${issues.critical.map(issue => renderIssue(issue, issueCounter++)).join('')}
                        </div>
                    \`;
                }

                // Major issues
                if (issues.major && issues.major.length > 0) {
                    issuesHtml += \`
                        <div class="severity-section">
                            <div class="severity-title major">Major</div>
                            \${issues.major.map(issue => renderIssue(issue, issueCounter++)).join('')}
                        </div>
                    \`;
                }

                // Minor issues
                if (issues.minor && issues.minor.length > 0) {
                    issuesHtml += \`
                        <div class="severity-section">
                            <div class="severity-title minor">Minor</div>
                            \${issues.minor.map(issue => renderIssue(issue, issueCounter++)).join('')}
                        </div>
                    \`;
                }

                // Enhancement issues
                if (issues.enhancement && issues.enhancement.length > 0) {
                    issuesHtml += \`
                        <div class="severity-section">
                            <div class="severity-title enhancement">Enhancement</div>
                            \${issues.enhancement.map(issue => renderIssue(issue, issueCounter++)).join('')}
                        </div>
                    \`;
                }

                if (issuesHtml === '') {
                    prioritizedIssuesDiv.innerHTML = '<div class="empty-state">No issues found! 🎉</div>';
                } else {
                    prioritizedIssuesDiv.innerHTML = issuesHtml;
                    // Attach event listeners to apply buttons
                    attachApplyButtonListeners();
                }
            } else {
                prioritizedIssuesDiv.innerHTML = '<div class="empty-state">No issues found! 🎉</div>';
            }

            // Display highlights
            if (result.highlights && result.highlights.positiveFindings && result.highlights.positiveFindings.length > 0) {
                highlightsDiv.innerHTML = \`
                    <div class="highlights">
                        <div class="highlights-title">Positive Findings</div>
                        <ul class="highlights-list">
                            \${result.highlights.positiveFindings.map(finding => \`<li>\${escapeHtml(finding)}</li>\`).join('')}
                        </ul>
                    </div>
                \`;
            } else {
                highlightsDiv.innerHTML = '<div class="empty-state">No highlights to display.</div>';
            }
        }

        function renderIssue(issue, issueId) {
            const applyButtonId = \`apply-btn-\${issueId}\`;
            let codeComparison = '';
            
            // Helper function to render highlighted code (for After section)
            function renderHighlightedCode(fullLine, highlightStart, highlightEnd) {
                if (!fullLine || highlightStart === undefined || highlightEnd === undefined) {
                    return escapeHtml(fullLine || '');
                }
                
                const before = escapeHtml(fullLine.substring(0, highlightStart));
                const highlighted = escapeHtml(fullLine.substring(highlightStart, highlightEnd));
                const after = escapeHtml(fullLine.substring(highlightEnd));
                
                return \`\${before}<span class="code-highlight">\${highlighted}</span>\${after}\`;
            }

            // Helper function to render highlighted code (for Before section)
            function renderHighlightedCodeBefore(fullLine, highlightStart, highlightEnd) {
                if (!fullLine || highlightStart === undefined || highlightEnd === undefined) {
                    return escapeHtml(fullLine || '');
                }
                
                const before = escapeHtml(fullLine.substring(0, highlightStart));
                const highlighted = escapeHtml(fullLine.substring(highlightStart, highlightEnd));
                const after = escapeHtml(fullLine.substring(highlightEnd));
                
                return \`\${before}<span class="code-highlight-before">\${highlighted}</span>\${after}\`;
            }
            
            // Show code comparison only for critical and major issues
            if ((issue.severity === 'critical' || issue.severity === 'major') && (issue.beforeCode || issue.afterCode)) {
                // Determine content for before section
                let beforeContent = '';
                if (issue.beforeCode) {
                    if (issue.fullLineBefore && issue.highlightStartBefore !== undefined && issue.highlightEndBefore !== undefined) {
                        beforeContent = renderHighlightedCodeBefore(issue.fullLineBefore, issue.highlightStartBefore, issue.highlightEndBefore);
                    } else if (issue.fullLineBefore) {
                        beforeContent = escapeHtml(issue.fullLineBefore);
                    } else {
                        beforeContent = escapeHtml(issue.beforeCode);
                    }
                }
                
                // Determine content for after section
                let afterContent = '';
                if (issue.afterCode) {
                    if (issue.fullLineAfter && issue.highlightStart !== undefined && issue.highlightEnd !== undefined) {
                        afterContent = renderHighlightedCode(issue.fullLineAfter, issue.highlightStart, issue.highlightEnd);
                    } else if (issue.fullLineAfter) {
                        afterContent = escapeHtml(issue.fullLineAfter);
                    } else {
                        afterContent = escapeHtml(issue.afterCode);
                    }
                }
                
                // Show side-by-side if we have both, otherwise show single section
                if (issue.beforeCode && issue.afterCode) {
                    codeComparison = \`
                        <div class="code-comparison">
                            <div class="code-before">
                                <div class="code-before-header">Before</div>
                                <div class="code-before-content full-line-code">\${beforeContent}</div>
                            </div>
                            <div class="code-after-wrapper">
                                <div class="code-after">
                                    <div class="code-after-header">After</div>
                                    <div class="code-after-content full-line-code">\${afterContent}</div>
                                    <div class="code-button-container">
                                        <button id="\${applyButtonId}" class="apply-fix-button" data-issue="\${escapeHtmlAttribute(JSON.stringify(issue))}">Apply</button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    \`;
                } else if (issue.beforeCode) {
                    codeComparison = \`
                        <div style="margin: 10px 0;">
                            <div style="font-weight: 600; margin-bottom: 5px; color: #f44336;">Problematic Code:</div>
                            <div class="code-before-content full-line-code">\${beforeContent}</div>
                        </div>
                    \`;
                } else if (issue.afterCode) {
                    codeComparison = \`
                        <div style="margin: 10px 0;">
                            <div style="font-weight: 600; margin-bottom: 5px; color: #4caf50;">Suggested Fix:</div>
                            <div class="code-after-content full-line-code">\${afterContent}</div>
                            <div class="code-button-container">
                                <button id="\${applyButtonId}" class="apply-fix-button" data-issue="\${escapeHtmlAttribute(JSON.stringify(issue))}">Apply</button>
                            </div>
                        </div>
                    \`;
                }
            }

            return \`
                <div class="issue-item \${issue.severity}" data-issue-id="\${issueId}">
                    <div class="issue-file">File: \${escapeHtml(issue.file)}\${issue.lineRange ? ':' + escapeHtml(issue.lineRange) : ''}</div>
                    <div class="issue-text"><strong>Issue:</strong> \${escapeHtml(issue.issue)}</div>
                    \${codeComparison}
                    <div class="fix-text"><strong>Fix:</strong> \${escapeHtml(issue.fix)}</div>
                    \${issue.category ? \`<div style="font-size: 11px; color: var(--vscode-descriptionForeground); margin-top: 5px;">Category: \${escapeHtml(issue.category)}</div>\` : ''}
                </div>
            \`;
        }

        function escapeHtml(text) {
            const div = document.createElement('div');
            div.textContent = text;
            return div.innerHTML;
        }

        function escapeHtmlAttribute(text) {
            if (text === null || text === undefined) {
                return '';
            }
            return String(text)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }
    </script>
</body>
</html>`;
    }
}



