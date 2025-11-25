import * as vscode from 'vscode';
import { CodeReviewPanel } from './codeReviewPanel';
import { GitService } from './gitService';
import { CodeReviewService } from './codeReviewService';

export function activate(context: vscode.ExtensionContext) {
    console.log('Cursor Code Review Assistant is now active!');

    const gitService = new GitService();
    const reviewService = new CodeReviewService(gitService);

    const disposable = vscode.commands.registerCommand('cursorCodeReview.startReview', () => {
        CodeReviewPanel.createOrShow(context.extensionUri, gitService, reviewService);
    });

    context.subscriptions.push(disposable);

    // Register webview serializer for persistence
    if (vscode.window.registerWebviewPanelSerializer) {
        vscode.window.registerWebviewPanelSerializer(CodeReviewPanel.viewType, {
            async deserializeWebviewPanel(webviewPanel: vscode.WebviewPanel, state: any) {
                CodeReviewPanel.revive(webviewPanel, context.extensionUri, gitService, reviewService);
            }
        });
    }
}

export function deactivate() {}







