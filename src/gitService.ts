import * as vscode from 'vscode';
import simpleGit, { SimpleGit, BranchSummary } from 'simple-git';

export interface BranchInfo {
    name: string;
    current: boolean;
}

export interface FileDiff {
    file: string;
    additions: number;
    deletions: number;
    diff: string;
}

export class GitService {
    private git: SimpleGit | null = null;
    private workspaceRoot: string | null = null;

    constructor() {
        this.initializeGit();
    }

    private async initializeGit() {
        const workspaceFolders = vscode.workspace.workspaceFolders;
        if (!workspaceFolders || workspaceFolders.length === 0) {
            vscode.window.showErrorMessage('No workspace folder found');
            return;
        }

        this.workspaceRoot = workspaceFolders[0].uri.fsPath;
        this.git = simpleGit(this.workspaceRoot);
    }

    async getBranches(): Promise<BranchInfo[]> {
        if (!this.git) {
            await this.initializeGit();
        }

        if (!this.git) {
            return [];
        }

        try {
            // Fetch to ensure we have latest remote branches
            await this.git.fetch(['origin']);
            
            // Get both local and remote branches
            const localBranches: BranchSummary = await this.git.branchLocal();
            const remoteBranches: BranchSummary = await this.git.branch(['-r']);
            const currentBranch = localBranches.current;
            
            const branchSet = new Set<string>();
            const branches: BranchInfo[] = [];
            
            // Add local branches
            Object.values(localBranches.branches).forEach(branch => {
                if (!branchSet.has(branch.name)) {
                    branchSet.add(branch.name);
                    branches.push({
                        name: branch.name,
                        current: branch.name === currentBranch
                    });
                }
            });
            
            // Add remote branches (without origin/ prefix for display)
            Object.keys(remoteBranches.branches).forEach(branchName => {
                const cleanName = branchName.replace(/^origin\//, '');
                if (!branchSet.has(cleanName) && !cleanName.includes('HEAD')) {
                    branchSet.add(cleanName);
                    branches.push({
                        name: cleanName,
                        current: false
                    });
                }
            });
            
            return branches.sort((a, b) => {
                if (a.current) return -1;
                if (b.current) return 1;
                return a.name.localeCompare(b.name);
            });
        } catch (error) {
            vscode.window.showErrorMessage(`Failed to get branches: ${error}`);
            return [];
        }
    }

    async getRemoteBranches(): Promise<string[]> {
        if (!this.git) {
            await this.initializeGit();
        }

        if (!this.git) {
            return [];
        }

        try {
            const branches = await this.git.branch(['-r']);
            return Object.keys(branches.branches).map(name => name.replace('origin/', ''));
        } catch (error) {
            console.error(`Failed to get remote branches: ${error}`);
            return [];
        }
    }

    async getDiff(sourceBranch: string, destinationBranch: string): Promise<FileDiff[]> {
        if (!this.git) {
            await this.initializeGit();
        }

        if (!this.git) {
            throw new Error('Git not initialized');
        }

        try {
            // Fetch latest changes from origin
            await this.git.fetch(['origin']);

            // Normalize branch names to use origin/ prefix
            const sourceRef = sourceBranch.startsWith('origin/') ? sourceBranch : `origin/${sourceBranch}`;
            const destRef = destinationBranch.startsWith('origin/') ? destinationBranch : `origin/${destinationBranch}`;

            // Get list of modified files only (exclude additions/deletions, only modifications)
            const modifiedFilesOutput = await this.git.raw([
                'diff',
                '--name-only',
                '--diff-filter=M',
                `${destRef}...${sourceRef}`
            ]);

            const modifiedFiles = modifiedFilesOutput
                .trim()
                .split('\n')
                .filter(file => file.length > 0);

            const fileDiffs: FileDiff[] = [];

            for (const file of modifiedFiles) {
                // Check if file has actual diff hunks (skip if no changes)
                const hasDiff = await this.git.diff([`${destRef}...${sourceRef}`, '--', file]);
                
                if (!hasDiff || hasDiff.trim().length === 0) {
                    continue; // Skip files with no actual diff
                }

                // Get detailed diff for the file
                const fileDiff = await this.git.diff([`${destRef}...${sourceRef}`, '--', file]);
                
                // Get diff summary for this specific file to get additions/deletions
                const fileSummary = await this.git.diffSummary([`${destRef}...${sourceRef}`, '--', file]);
                const fileEntry = fileSummary.files.find(f => f.file === file);
                
                const additions = fileEntry && 'insertions' in fileEntry ? fileEntry.insertions : 0;
                const deletions = fileEntry && 'deletions' in fileEntry ? fileEntry.deletions : 0;
                
                fileDiffs.push({
                    file: file,
                    additions,
                    deletions,
                    diff: fileDiff
                });
            }

            return fileDiffs;
        } catch (error) {
            throw new Error(`Failed to get diff: ${error}`);
        }
    }

    async getCurrentBranch(): Promise<string | null> {
        if (!this.git) {
            await this.initializeGit();
        }

        if (!this.git) {
            return null;
        }

        try {
            const branches = await this.git.branchLocal();
            return branches.current;
        } catch (error) {
            return null;
        }
    }

    async switchBranch(branchName: string): Promise<boolean> {
        if (!this.git) {
            await this.initializeGit();
        }

        if (!this.git) {
            return false;
        }

        try {
            // Check if branch exists locally
            const branches = await this.git.branchLocal();
            const branchExists = branches.all.includes(branchName);
            
            if (!branchExists) {
                // Try to checkout remote branch
                await this.git.checkout(['-b', branchName, `origin/${branchName}`]);
            } else {
                await this.git.checkout(branchName);
            }
            
            return true;
        } catch (error) {
            console.error(`Failed to switch branch: ${error}`);
            return false;
        }
    }

    async getFileContent(filePath: string): Promise<string | null> {
        if (!this.workspaceRoot) {
            await this.initializeGit();
        }

        if (!this.workspaceRoot) {
            return null;
        }

        try {
            const fs = require('fs');
            const path = require('path');
            const fullPath = path.join(this.workspaceRoot, filePath);
            
            if (fs.existsSync(fullPath)) {
                return fs.readFileSync(fullPath, 'utf8');
            }
            return null;
        } catch (error) {
            console.error(`Failed to read file ${filePath}: ${error}`);
            return null;
        }
    }
}

