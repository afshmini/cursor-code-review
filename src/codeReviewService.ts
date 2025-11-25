import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { FileDiff, GitService } from './gitService';

export type IssueSeverity = 'critical' | 'major' | 'minor' | 'enhancement';

export interface ReviewIssue {
    severity: IssueSeverity;
    file: string;
    lineRange?: string;
    issue: string;
    fix: string;
    category: string;
    beforeCode?: string;
    afterCode?: string;
    fullLineBefore?: string; // Full line with highlighted problematic code
    fullLineAfter?: string; // Full line with highlighted suggestion
    highlightStartBefore?: number; // Start position of highlight in fullLineBefore
    highlightEndBefore?: number; // End position of highlight in fullLineBefore
    highlightStart?: number; // Start position of highlight in fullLineAfter
    highlightEnd?: number; // End position of highlight in fullLineAfter
    lineNumber?: number;
    originalLine?: string;
}

export interface ReviewHighlights {
    positiveFindings: string[];
}

export interface ComprehensiveReviewResult {
    highLevelSummary: {
        productImpact: string;
        engineeringApproach: string;
    };
    prioritizedIssues: {
        critical: ReviewIssue[];
        major: ReviewIssue[];
        minor: ReviewIssue[];
        enhancement: ReviewIssue[];
    };
    highlights: ReviewHighlights;
    stats: {
        totalFiles: number;
        totalIssues: number;
        filesReviewed: number;
    };
}

export class CodeReviewService {
    private outputChannel: vscode.OutputChannel;
    private gitService: GitService | null = null;

    constructor(gitService?: GitService) {
        this.outputChannel = vscode.window.createOutputChannel('Code Review');
        this.gitService = gitService || null;
    }

    async reviewCode(diffs: FileDiff[], sourceBranch: string, destinationBranch: string, taskDescription?: string): Promise<ComprehensiveReviewResult> {
        this.outputChannel.appendLine('Starting comprehensive code review...');
        this.outputChannel.show(true);

        if (diffs.length === 0) {
            return {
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
            };
        }

        const allIssues: ReviewIssue[] = [];
        const positiveFindings: string[] = [];

        // Review each file
        for (const fileDiff of diffs) {
            this.outputChannel.appendLine(`Reviewing file: ${fileDiff.file}`);
            
            try {
                // Get actual file content from workspace for accurate line detection
                const actualFileContent = await this.getActualFileContent(fileDiff.file);
                const fileIssues = await this.comprehensiveFileReview(fileDiff, actualFileContent, taskDescription);
                allIssues.push(...fileIssues);
                
                // Collect positive findings
                const highlights = this.identifyHighlights(fileDiff);
                positiveFindings.push(...highlights);
            } catch (error) {
                this.outputChannel.appendLine(`Error reviewing ${fileDiff.file}: ${error}`);
            }
        }

        // Generate high-level summary
        const highLevelSummary = this.generateHighLevelSummary(diffs, sourceBranch, destinationBranch);

        // Categorize issues by severity
        const prioritizedIssues = this.categorizeIssues(allIssues);

        this.outputChannel.appendLine(`Review completed. Reviewed ${diffs.length} files, found ${allIssues.length} issues.`);

        return {
            highLevelSummary,
            prioritizedIssues,
            highlights: { positiveFindings: [...new Set(positiveFindings)] },
            stats: {
                totalFiles: diffs.length,
                totalIssues: allIssues.length,
                filesReviewed: diffs.length
            }
        };
    }

    private generateHighLevelSummary(diffs: FileDiff[], sourceBranch: string, destinationBranch: string): { productImpact: string; engineeringApproach: string } {
        const totalChanges = diffs.reduce((sum, d) => sum + d.additions + d.deletions, 0);
        const fileTypes = this.analyzeFileTypes(diffs);
        const patterns = this.identifyPatterns(diffs);

        // Product Impact
        const productImpact = this.inferProductImpact(diffs, fileTypes);

        // Engineering Approach
        const engineeringApproach = this.inferEngineeringApproach(diffs, patterns, fileTypes);

        return {
            productImpact,
            engineeringApproach
        };
    }

    private inferProductImpact(diffs: FileDiff[], fileTypes: Map<string, number>): string {
        const hasUI = fileTypes.has('tsx') || fileTypes.has('jsx') || fileTypes.has('vue') || fileTypes.has('html');
        const hasAPI = fileTypes.has('ts') && (diffs.some(d => d.file.includes('api') || d.file.includes('route')));
        const hasTests = fileTypes.has('test') || fileTypes.has('spec');
        const hasConfig = fileTypes.has('json') || fileTypes.has('yaml') || fileTypes.has('yml');

        const impacts: string[] = [];
        
        if (hasUI) {
            impacts.push('user interface updates');
        }
        if (hasAPI) {
            impacts.push('API or backend functionality');
        }
        if (hasTests) {
            impacts.push('test coverage improvements');
        }
        if (hasConfig) {
            impacts.push('configuration or infrastructure changes');
        }

        if (impacts.length === 0) {
            return `This change introduces ${diffs.length} file modification(s) affecting core functionality.`;
        }

        return `This change delivers ${impacts.join(', ')}.`;
    }

    private inferEngineeringApproach(diffs: FileDiff[], patterns: Set<string>, fileTypes: Map<string, number>): string {
        const approaches: string[] = [];

        if (patterns.has('async') || patterns.has('await')) {
            approaches.push('async/await patterns');
        }
        if (patterns.has('class') || patterns.has('interface')) {
            approaches.push('object-oriented design');
        }
        if (patterns.has('function') && patterns.has('const')) {
            approaches.push('functional programming patterns');
        }
        if (fileTypes.has('test') || fileTypes.has('spec')) {
            approaches.push('test-driven development');
        }

        if (approaches.length === 0) {
            return 'Standard implementation following established codebase patterns.';
        }

        return `Key patterns include: ${approaches.join(', ')}.`;
    }

    private analyzeFileTypes(diffs: FileDiff[]): Map<string, number> {
        const types = new Map<string, number>();
        for (const diff of diffs) {
            const ext = diff.file.split('.').pop()?.toLowerCase() || 'unknown';
            types.set(ext, (types.get(ext) || 0) + 1);
        }
        return types;
    }

    private identifyPatterns(diffs: FileDiff[]): Set<string> {
        const patterns = new Set<string>();
        const allDiff = diffs.map(d => d.diff).join('\n');
        
        if (allDiff.includes('async ') || allDiff.includes('await ')) patterns.add('async');
        if (allDiff.includes('class ') || allDiff.includes('interface ')) patterns.add('class');
        if (allDiff.includes('function ') || allDiff.includes('=>')) patterns.add('function');
        if (allDiff.includes('const ') || allDiff.includes('let ')) patterns.add('const');
        if (allDiff.includes('import ') || allDiff.includes('require(')) patterns.add('import');
        if (allDiff.includes('export ')) patterns.add('export');
        if (allDiff.includes('try ') || allDiff.includes('catch ')) patterns.add('try-catch');
        if (allDiff.includes('Promise')) patterns.add('promise');
        
        return patterns;
    }

    private async getActualFileContent(filePath: string): Promise<string[] | null> {
        try {
            const workspaceFolders = vscode.workspace.workspaceFolders;
            if (!workspaceFolders || workspaceFolders.length === 0) {
                return null;
            }

            const workspaceRoot = workspaceFolders[0].uri.fsPath;
            const fullPath = path.join(workspaceRoot, filePath);
            
            if (fs.existsSync(fullPath)) {
                const content = fs.readFileSync(fullPath, 'utf8');
                return content.split('\n');
            }
            return null;
        } catch (error) {
            this.outputChannel.appendLine(`Failed to read file ${filePath}: ${error}`);
            return null;
        }
    }

    private async comprehensiveFileReview(fileDiff: FileDiff, actualFileLines: string[] | null, taskDescription?: string): Promise<ReviewIssue[]> {
        const issues: ReviewIssue[] = [];
        const lines = fileDiff.diff.split('\n');
        
        let diffLineNumber = 0; // Line number from diff (1-based)
        let hunkStart = 0;
        let hunkEnd = 0;
        let inHunk = false;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            
            // Parse diff hunk headers
            if (line.startsWith('@@')) {
                const match = line.match(/@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
                if (match) {
                    hunkStart = parseInt(match[3], 10); // Line number in new file from diff
                    hunkEnd = hunkStart + (parseInt(match[4] || '1', 10) - 1);
                    diffLineNumber = hunkStart; // Reset to hunk start
                    inHunk = true;
                }
            }

            if (line.startsWith('+') && !line.startsWith('+++')) {
                const code = line.substring(1);
                
                // Find the actual line number in the current file by searching for the code
                let actualLineNumber = diffLineNumber;
                let actualLine = code;
                
                if (actualFileLines && actualFileLines.length > 0) {
                    const codeTrimmed = code.trim();
                    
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
                    
                    // First try the diff line number (might be correct)
                    if (diffLineNumber > 0 && diffLineNumber <= actualFileLines.length) {
                        const candidateLine = actualFileLines[diffLineNumber - 1];
                        if (linesMatch(candidateLine, code)) {
                            actualLine = candidateLine;
                            actualLineNumber = diffLineNumber;
                        } else {
                            // Search around the diff line number first (±20 lines)
                            const searchStart = Math.max(0, diffLineNumber - 21); // Convert to 0-based
                            const searchEnd = Math.min(actualFileLines.length, diffLineNumber + 19);
                            let found = false;
                            
                            for (let j = searchStart; j < searchEnd; j++) {
                                const fileLine = actualFileLines[j];
                                if (linesMatch(fileLine, code)) {
                                    actualLine = fileLine;
                                    actualLineNumber = j + 1; // Convert to 1-based
                                    found = true;
                                    break;
                                }
                            }
                            
                            // If not found nearby, search the entire file
                            if (!found) {
                                for (let j = 0; j < actualFileLines.length; j++) {
                                    const fileLine = actualFileLines[j];
                                    if (linesMatch(fileLine, code)) {
                                        actualLine = fileLine;
                                        actualLineNumber = j + 1; // Convert to 1-based
                                        break;
                                    }
                                }
                            }
                        }
                    } else {
                        // Search for the line in the file
                        for (let j = 0; j < actualFileLines.length; j++) {
                            const fileLine = actualFileLines[j];
                            if (linesMatch(fileLine, code)) {
                                actualLine = fileLine;
                                actualLineNumber = j + 1; // Convert to 1-based
                                break;
                            }
                        }
                    }
                }

                // Evaluate against all 14 criteria using the actual line number
                issues.push(...this.evaluateDesignArchitecture(fileDiff, code, actualLineNumber, actualLine, hunkStart, hunkEnd));
                issues.push(...this.evaluateComplexityMaintainability(fileDiff, code, actualLineNumber, actualLine, hunkStart, hunkEnd));
                issues.push(...this.evaluateFunctionalityCorrectness(fileDiff, code, actualLineNumber, actualLine, hunkStart, hunkEnd));
                issues.push(...this.evaluateReadabilityNaming(fileDiff, code, actualLineNumber, actualLine, hunkStart, hunkEnd));
                issues.push(...this.evaluateBestPractices(fileDiff, code, actualLineNumber, actualLine, hunkStart, hunkEnd));
                issues.push(...this.evaluateTestCoverage(fileDiff, code, actualLineNumber, actualLine, hunkStart, hunkEnd));
                issues.push(...this.evaluateStandardizationStyle(fileDiff, code, actualLineNumber, actualLine, hunkStart, hunkEnd));
                issues.push(...this.evaluateDocumentation(fileDiff, code, actualLineNumber, actualLine, hunkStart, hunkEnd));
                issues.push(...this.evaluateSecurityCompliance(fileDiff, code, actualLineNumber, actualLine, hunkStart, hunkEnd));
                issues.push(...this.evaluatePerformanceScalability(fileDiff, code, actualLineNumber, actualLine, hunkStart, hunkEnd));
                issues.push(...this.evaluateObservabilityLogging(fileDiff, code, actualLineNumber, actualLine, hunkStart, hunkEnd));
                issues.push(...this.evaluateAccessibilityI18n(fileDiff, code, actualLineNumber, actualLine, hunkStart, hunkEnd));
                issues.push(...this.evaluateCICDDevOps(fileDiff, code, actualLineNumber, actualLine, hunkStart, hunkEnd));
                issues.push(...this.evaluateAIAssistedCode(fileDiff, code, actualLineNumber, actualLine, hunkStart, hunkEnd));

                diffLineNumber++;
            } else if (line.startsWith('-') && !line.startsWith('---')) {
                // Track deletions for context - don't increment diffLineNumber for deletions
            } else if (line.startsWith(' ') && !line.startsWith('---')) {
                // Context line - increment diff line number
                diffLineNumber++;
            }
        }

        // File-level analysis
        issues.push(...this.analyzeFileLevel(fileDiff));

        // If task description is provided, add task-specific review
        if (taskDescription && taskDescription.trim().length > 0) {
            const taskIssues = await this.reviewAgainstTaskDescription(fileDiff, actualFileLines, taskDescription);
            issues.push(...taskIssues);
        }

        // Post-process issues to add full line with highlighting
        return issues.map(issue => this.addFullLineHighlighting(issue));
    }

    private async reviewAgainstTaskDescription(fileDiff: FileDiff, actualFileLines: string[] | null, taskDescription: string): Promise<ReviewIssue[]> {
        const issues: ReviewIssue[] = [];
        
        if (!actualFileLines || actualFileLines.length === 0) {
            return issues;
        }

        // Extract meaningful information from task description
        const taskLower = taskDescription.toLowerCase();
        const fileContent = actualFileLines.join('\n');
        const fileContentLower = fileContent.toLowerCase();
        const diffContent = fileDiff.diff.toLowerCase();

        // Analyze task description for key requirements
        const taskRequirements = this.extractTaskRequirements(taskDescription);
        
        // Analyze what the code actually does based on diff and file content
        const codeAnalysis = this.analyzeCodeChanges(fileDiff, actualFileLines);

        // Compare task requirements with code implementation
        for (const requirement of taskRequirements) {
            const requirementLower = requirement.toLowerCase();
            
            // Check if requirement is addressed in the code
            const isAddressed = this.checkRequirementAddressed(requirementLower, fileContentLower, diffContent, codeAnalysis);
            
            if (!isAddressed.found) {
                // Requirement not found - suggest implementation
                const suggestion = this.generateTaskSuggestion(requirement, codeAnalysis, fileDiff.file);
                if (suggestion) {
                    issues.push(suggestion);
                }
            } else if (isAddressed.needsImprovement) {
                // Requirement found but may need improvement
                const improvement = this.generateTaskImprovement(requirement, isAddressed.context, codeAnalysis, fileDiff.file);
                if (improvement) {
                    issues.push(improvement);
                }
            }
        }

        // Check for common task patterns
        this.checkCommonTaskPatterns(taskDescription, fileDiff, actualFileLines, issues);

        return issues;
    }

    private extractTaskRequirements(taskDescription: string): string[] {
        const requirements: string[] = [];
        
        // Extract action verbs and their objects
        const actionPatterns = [
            /(?:add|implement|create|build|develop)\s+([^,\.]+?)(?:,|\.|$)/gi,
            /(?:fix|resolve|correct|repair)\s+([^,\.]+?)(?:,|\.|$)/gi,
            /(?:update|modify|change|improve)\s+([^,\.]+?)(?:,|\.|$)/gi,
            /(?:ensure|verify|validate|check)\s+([^,\.]+?)(?:,|\.|$)/gi,
            /(?:remove|delete|eliminate)\s+([^,\.]+?)(?:,|\.|$)/gi
        ];

        for (const pattern of actionPatterns) {
            let match;
            while ((match = pattern.exec(taskDescription)) !== null) {
                const requirement = match[1].trim();
                if (requirement.length > 3 && !requirements.includes(requirement)) {
                    requirements.push(requirement);
                }
            }
        }

        // If no patterns found, use the whole description as a requirement
        if (requirements.length === 0) {
            requirements.push(taskDescription);
        }

        return requirements;
    }

    private analyzeCodeChanges(fileDiff: FileDiff, actualFileLines: string[] | null): {
        addedFunctions: string[];
        modifiedFunctions: string[];
        addedClasses: string[];
        addedImports: string[];
        keyChanges: string[];
    } {
        const analysis = {
            addedFunctions: [] as string[],
            modifiedFunctions: [] as string[],
            addedClasses: [] as string[],
            addedImports: [] as string[],
            keyChanges: [] as string[]
        };

        const diffLines = fileDiff.diff.split('\n');
        const addedCode: string[] = [];

        for (const line of diffLines) {
            if (line.startsWith('+') && !line.startsWith('+++')) {
                const code = line.substring(1).trim();
                if (code.length > 0) {
                    addedCode.push(code);
                    
                    // Detect function definitions
                    const functionMatch = code.match(/(?:function|const|let|var)\s+(\w+)\s*[=\(]/);
                    if (functionMatch) {
                        analysis.addedFunctions.push(functionMatch[1]);
                    }

                    // Detect class definitions
                    const classMatch = code.match(/class\s+(\w+)/);
                    if (classMatch) {
                        analysis.addedClasses.push(classMatch[1]);
                    }

                    // Detect imports
                    const importMatch = code.match(/(?:import|from)\s+['"]([^'"]+)['"]/);
                    if (importMatch) {
                        analysis.addedImports.push(importMatch[1]);
                    }
                }
            }
        }

        // Extract key changes (non-trivial additions)
        analysis.keyChanges = addedCode.filter(line => {
            const trimmed = line.trim();
            return trimmed.length > 10 && 
                   !trimmed.startsWith('//') && 
                   !trimmed.startsWith('*') &&
                   !trimmed.startsWith('*/');
        }).slice(0, 10); // Limit to 10 key changes

        return analysis;
    }

    private checkRequirementAddressed(
        requirement: string, 
        fileContent: string, 
        diffContent: string,
        codeAnalysis: ReturnType<typeof this.analyzeCodeChanges>
    ): { found: boolean; needsImprovement: boolean; context?: string } {
        // Extract key terms from requirement
        const requirementTerms = requirement.split(/\s+/)
            .filter(term => term.length > 3)
            .map(term => term.toLowerCase());

        // Check if requirement terms appear in code
        let foundCount = 0;
        let context = '';

        for (const term of requirementTerms) {
            if (fileContent.includes(term) || diffContent.includes(term)) {
                foundCount++;
            }
        }

        const found = foundCount >= requirementTerms.length * 0.5;

        // Check in function/class names
        const allNames = [...codeAnalysis.addedFunctions, ...codeAnalysis.addedClasses];
        const nameMatches = requirementTerms.filter(term => 
            allNames.some(name => name.toLowerCase().includes(term))
        );

        if (nameMatches.length > 0) {
            context = `Found in ${nameMatches.length > 0 ? 'function/class names' : 'code content'}`;
        }

        // Determine if improvement is needed
        const needsImprovement = found && foundCount < requirementTerms.length * 0.8;

        return { found, needsImprovement, context };
    }

    private generateTaskSuggestion(
        requirement: string, 
        codeAnalysis: ReturnType<typeof this.analyzeCodeChanges>,
        filePath: string
    ): ReviewIssue | null {
        // Generate specific suggestion based on requirement
        const requirementLower = requirement.toLowerCase();
        
        let issue = '';
        let fix = '';

        if (requirementLower.includes('error') || requirementLower.includes('exception') || requirementLower.includes('handle')) {
            issue = `Task requires error handling for: ${requirement}`;
            fix = `Add try-catch blocks or error handling logic to properly handle errors related to: ${requirement}`;
        } else if (requirementLower.includes('test') || requirementLower.includes('spec')) {
            issue = `Task requires test coverage for: ${requirement}`;
            fix = `Add unit tests or integration tests to verify: ${requirement}`;
        } else if (requirementLower.includes('validate') || requirementLower.includes('check')) {
            issue = `Task requires validation for: ${requirement}`;
            fix = `Add validation logic to ensure: ${requirement}`;
        } else if (requirementLower.includes('log') || requirementLower.includes('debug')) {
            issue = `Task requires logging for: ${requirement}`;
            fix = `Add appropriate logging statements to track: ${requirement}`;
        } else {
            issue = `Task requirement may not be fully implemented: ${requirement}`;
            fix = `Review and ensure the code properly implements: ${requirement}`;
        }

        return {
            severity: 'enhancement',
            file: filePath,
            lineRange: 'file-level',
            lineNumber: 0,
            originalLine: '',
            issue: issue,
            fix: fix,
            category: 'Task Alignment',
            beforeCode: 'Current implementation',
            afterCode: `Implementation that addresses: ${requirement}`
        };
    }

    private generateTaskImprovement(
        requirement: string,
        context: string | undefined,
        codeAnalysis: ReturnType<typeof this.analyzeCodeChanges>,
        filePath: string
    ): ReviewIssue | null {
        return {
            severity: 'minor',
            file: filePath,
            lineRange: 'file-level',
            lineNumber: 0,
            originalLine: '',
            issue: `Task requirement "${requirement}" is partially addressed but could be improved`,
            fix: `Enhance the implementation to more fully address: ${requirement}. ${context || ''}`,
            category: 'Task Alignment',
            beforeCode: 'Current partial implementation',
            afterCode: `Enhanced implementation for: ${requirement}`
        };
    }

    private checkCommonTaskPatterns(
        taskDescription: string,
        fileDiff: FileDiff,
        actualFileLines: string[] | null,
        issues: ReviewIssue[]
    ): void {
        const taskLower = taskDescription.toLowerCase();
        const fileContent = actualFileLines?.join('\n') || '';
        const fileContentLower = fileContent.toLowerCase();

        // Check for authentication-related tasks
        if (taskLower.includes('auth') || taskLower.includes('login') || taskLower.includes('password')) {
            if (!fileContentLower.includes('password') && !fileContentLower.includes('token') && !fileContentLower.includes('session')) {
                issues.push({
                    severity: 'major',
                    file: fileDiff.file,
                    lineRange: 'file-level',
                    lineNumber: 0,
                    originalLine: '',
                    issue: 'Authentication-related task detected but no authentication logic found',
                    fix: 'Implement proper authentication mechanism (password hashing, token validation, session management)',
                    category: 'Task Alignment',
                    beforeCode: 'Missing authentication implementation',
                    afterCode: 'Add authentication logic: password hashing, token validation, session management'
                });
            }
        }

        // Check for API-related tasks
        if (taskLower.includes('api') || taskLower.includes('endpoint') || taskLower.includes('route')) {
            if (!fileContentLower.includes('router') && !fileContentLower.includes('route') && !fileContentLower.includes('endpoint')) {
                issues.push({
                    severity: 'enhancement',
                    file: fileDiff.file,
                    lineRange: 'file-level',
                    lineNumber: 0,
                    originalLine: '',
                    issue: 'API/endpoint task detected but no route definitions found',
                    fix: 'Add API route definitions and handlers for the endpoints mentioned in the task',
                    category: 'Task Alignment',
                    beforeCode: 'Missing API route definitions',
                    afterCode: 'Add route definitions: router.get/post/put/delete(...) with proper handlers'
                });
            }
        }

        // Check for database-related tasks
        if (taskLower.includes('database') || taskLower.includes('db') || taskLower.includes('query') || taskLower.includes('model')) {
            if (!fileContentLower.includes('query') && !fileContentLower.includes('model') && !fileContentLower.includes('schema')) {
                issues.push({
                    severity: 'enhancement',
                    file: fileDiff.file,
                    lineRange: 'file-level',
                    lineNumber: 0,
                    originalLine: '',
                    issue: 'Database-related task detected but no database operations found',
                    fix: 'Add database queries, models, or schema definitions as required by the task',
                    category: 'Task Alignment',
                    beforeCode: 'Missing database operations',
                    afterCode: 'Add database queries/models: SELECT, INSERT, UPDATE, DELETE operations or model definitions'
                });
            }
        }
    }

    private addFullLineHighlighting(issue: ReviewIssue): ReviewIssue {
        // If fullLineBefore and fullLineAfter are already set, we're done
        if (issue.fullLineBefore && issue.fullLineAfter && 
            issue.highlightStartBefore !== undefined && issue.highlightStart !== undefined) {
            return issue;
        }

        // Always set fullLineBefore if we have originalLine
        if (issue.originalLine && !issue.fullLineBefore) {
            issue.fullLineBefore = issue.originalLine;
        }

        if (!issue.beforeCode || !issue.afterCode) {
            return issue;
        }

        if (!issue.originalLine) {
            return issue;
        }

        const originalLine = issue.originalLine;
        // Don't trim - keep exact whitespace from the actual line
        const beforeCode = issue.beforeCode;
        const afterCode = issue.afterCode;

        // For multi-line replacements, use the afterCode as-is
        if (afterCode.includes('\n')) {
            // Set fullLineBefore if not already set
            if (!issue.fullLineBefore) {
                issue.fullLineBefore = originalLine;
            }
            // Try to find and highlight the beforeCode
            if (issue.highlightStartBefore === undefined) {
                let beforeIndex = originalLine.indexOf(beforeCode);
                if (beforeIndex === -1) {
                    const beforeCodeTrimmed = beforeCode.trim();
                    beforeIndex = originalLine.indexOf(beforeCodeTrimmed);
                    if (beforeIndex !== -1) {
                        issue.highlightStartBefore = beforeIndex;
                        issue.highlightEndBefore = beforeIndex + beforeCodeTrimmed.length;
                    }
                } else {
                    issue.highlightStartBefore = beforeIndex;
                    issue.highlightEndBefore = beforeIndex + beforeCode.length;
                }
            }
            return issue;
        }

        // Set fullLineBefore if not already set
        if (!issue.fullLineBefore) {
            issue.fullLineBefore = originalLine;
        }

        // Try to find and highlight the beforeCode
        if (issue.highlightStartBefore === undefined) {
            let beforeIndex = originalLine.indexOf(beforeCode);
            
            // If not found, try trimmed version
            if (beforeIndex === -1) {
                const beforeCodeTrimmed = beforeCode.trim();
                beforeIndex = originalLine.indexOf(beforeCodeTrimmed);
                if (beforeIndex !== -1) {
                    issue.highlightStartBefore = beforeIndex;
                    issue.highlightEndBefore = beforeIndex + beforeCodeTrimmed.length;
                }
            } else {
                issue.highlightStartBefore = beforeIndex;
                issue.highlightEndBefore = beforeIndex + beforeCode.length;
            }
        }

        // Try to find the beforeCode in the original line (exact match)
        let beforeIndex = originalLine.indexOf(beforeCode);
        
        // If not found, try trimmed version
        if (beforeIndex === -1) {
            const beforeCodeTrimmed = beforeCode.trim();
            beforeIndex = originalLine.indexOf(beforeCodeTrimmed);
        }
        
        if (beforeIndex !== -1) {
            // Replace the beforeCode with afterCode in the full line
            const beforeLength = beforeIndex === originalLine.indexOf(beforeCode) 
                ? beforeCode.length 
                : beforeCode.trim().length;
            
            const fullLineAfter = originalLine.substring(0, beforeIndex) + 
                                 afterCode + 
                                 originalLine.substring(beforeIndex + beforeLength);
            
            issue.fullLineAfter = fullLineAfter;
            issue.highlightStart = beforeIndex;
            issue.highlightEnd = beforeIndex + afterCode.length;
        } else {
            // If exact match not found, still set fullLineAfter with just the afterCode
            // This ensures we show something
            issue.fullLineAfter = afterCode;
            issue.highlightStart = 0;
            issue.highlightEnd = afterCode.length;
        }

        return issue;
    }

    // 1. Design & Architecture
    private evaluateDesignArchitecture(fileDiff: FileDiff, code: string, line: number, actualLine: string, hunkStart: number, hunkEnd: number): ReviewIssue[] {
        const issues: ReviewIssue[] = [];
        
        // Check for tight coupling (direct imports of implementation details)
        const deepImportMatch = actualLine.match(/(import\s+.*\s+from\s+['"]\.\.\/.*\/.*\/.*['"])/);
        if (deepImportMatch) {
            const fullLine = actualLine;
            const beforeCode = deepImportMatch[1];
            const beforeIndex = fullLine.indexOf(beforeCode);
            
            if (beforeIndex !== -1) {
                // Suggest using barrel export
                const importParts = beforeCode.match(/import\s+(.*)\s+from\s+(['"])(.*)(['"])/);
                if (importParts) {
                    const imports = importParts[1];
                    const quote = importParts[2];
                    const path = importParts[3];
                    const newPath = path.split('/').slice(0, -1).join('/') + '/index';
                    const afterCode = `import ${imports} from ${quote}${newPath}${quote}`;
                    const fullLineAfter = fullLine.substring(0, beforeIndex) + 
                                         afterCode + 
                                         fullLine.substring(beforeIndex + beforeCode.length);
                    
                    issues.push({
                        severity: 'minor',
                        file: fileDiff.file,
                        lineRange: `${line}`,
                        lineNumber: line,
                        originalLine: fullLine,
                        issue: 'Deep import path suggests potential tight coupling',
                        fix: 'Consider using barrel exports or dependency injection to reduce coupling',
                        category: 'Design & Architecture',
                        beforeCode: beforeCode,
                        afterCode: afterCode,
                        fullLineBefore: fullLine,
                        fullLineAfter: fullLineAfter,
                        highlightStartBefore: beforeIndex,
                        highlightEndBefore: beforeIndex + beforeCode.length,
                        highlightStart: beforeIndex,
                        highlightEnd: beforeIndex + afterCode.length
                    });
                }
            }
        }

        // Check for speculative features (commented out code blocks)
        if (actualLine.trim().startsWith('//') && actualLine.length > 50) {
            const fullLine = actualLine;
            const commentedCode = fullLine.trim();
            const beforeIndex = fullLine.indexOf(commentedCode);
            
            if (beforeIndex !== -1) {
                // Suggest removing the comment
                const afterCode = ''; // Remove commented code
                const fullLineAfter = fullLine.substring(0, beforeIndex).trimEnd();
                
                issues.push({
                    severity: 'enhancement',
                    file: fileDiff.file,
                    lineRange: `${line}`,
                    lineNumber: line,
                    originalLine: fullLine,
                    issue: 'Large commented code block may indicate speculative feature',
                    fix: 'Remove commented code or move to version control history',
                    category: 'Design & Architecture',
                    beforeCode: commentedCode,
                    afterCode: afterCode,
                    fullLineBefore: fullLine,
                    fullLineAfter: fullLineAfter || '// Removed commented code',
                    highlightStartBefore: beforeIndex,
                    highlightEndBefore: beforeIndex + commentedCode.length
                });
            }
        }

        return issues;
    }

    // 2. Complexity & Maintainability
    private evaluateComplexityMaintainability(fileDiff: FileDiff, code: string, line: number, actualLine: string, hunkStart: number, hunkEnd: number): ReviewIssue[] {
        const issues: ReviewIssue[] = [];
        
        // Check for nested conditionals
        const nestedIfMatch = actualLine.match(/(if\s*\([^)]*\)\s*\{[^}]*if\s*\([^)]*\))/);
        if (nestedIfMatch && (code.match(/if\s*\([^)]*\)\s*\{[^}]*if\s*\(/g) || []).length > 2) {
            const fullLine = actualLine;
            const beforeCode = nestedIfMatch[1];
            const beforeIndex = fullLine.indexOf(beforeCode);
            
            if (beforeIndex !== -1) {
                // Suggest extracting to helper function
                const conditionMatch = beforeCode.match(/if\s*\(([^)]+)\)/);
                if (conditionMatch) {
                    const condition = conditionMatch[1];
                    const afterCode = `if (!${condition}) return;\n  // ... rest of logic`;
                    const fullLineAfter = fullLine.substring(0, beforeIndex) + 
                                         afterCode + 
                                         fullLine.substring(beforeIndex + beforeCode.length);
                    
                    issues.push({
                        severity: 'minor',
                        file: fileDiff.file,
                        lineRange: `${hunkStart}-${hunkEnd}`,
                        lineNumber: line,
                        originalLine: fullLine,
                        issue: 'Deeply nested conditionals increase cyclomatic complexity',
                        fix: 'Extract nested conditions into well-named helper functions or use early returns',
                        category: 'Complexity & Maintainability',
                        beforeCode: beforeCode,
                        afterCode: afterCode,
                        fullLineBefore: fullLine,
                        fullLineAfter: fullLineAfter,
                        highlightStartBefore: beforeIndex,
                        highlightEndBefore: beforeIndex + beforeCode.length
                    });
                }
            }
        }

        // Check for duplicate logic patterns
        const duplicatePatternMatch = actualLine.match(/(\w+\([^)]*\)\s*\{[^}]{50,}\})/);
        if (duplicatePatternMatch && (fileDiff.diff.match(/(\w+\([^)]*\)\s*\{[^}]{50,}\})/g)?.length || 0) > 3) {
            const fullLine = actualLine;
            const beforeCode = duplicatePatternMatch[1];
            const beforeIndex = fullLine.indexOf(beforeCode);
            
            if (beforeIndex !== -1) {
                // Suggest extracting to function
                const functionNameMatch = beforeCode.match(/(\w+)\s*\(/);
                const functionName = functionNameMatch ? functionNameMatch[1] : 'extractedFunction';
                const afterCode = `// Extract to: function ${functionName}() { ... }`;
                const fullLineAfter = `// Extract duplicate logic to reusable function\n${fullLine}`;
                
                issues.push({
                    severity: 'minor',
                    file: fileDiff.file,
                    lineRange: `${hunkStart}-${hunkEnd}`,
                    lineNumber: line,
                    originalLine: fullLine,
                    issue: 'Repeated code patterns detected',
                    fix: 'Abstract duplicate logic into reusable functions (DRY principle)',
                    category: 'Complexity & Maintainability',
                    beforeCode: beforeCode,
                    afterCode: afterCode,
                    fullLineBefore: fullLine,
                    fullLineAfter: fullLineAfter,
                    highlightStartBefore: beforeIndex,
                    highlightEndBefore: beforeIndex + beforeCode.length
                });
            }
        }

        return issues;
    }

    // 3. Functionality & Correctness
    private evaluateFunctionalityCorrectness(fileDiff: FileDiff, code: string, line: number, actualLine: string, hunkStart: number, hunkEnd: number): ReviewIssue[] {
        const issues: ReviewIssue[] = [];
        
        // Check for missing null/undefined checks
        const arrayAccessMatch = actualLine.match(/(\w+)\.(length|map|filter|forEach|find)\s*\(/);
        if (arrayAccessMatch && !actualLine.match(/if\s*\(.*\)|&&|\?\?/)) {
            const context = fileDiff.diff.substring(Math.max(0, fileDiff.diff.indexOf(code) - 200), fileDiff.diff.indexOf(code) + 200);
            if (!context.match(/if\s*\(.*\)|&&|\?\?|Optional/)) {
                const varName = arrayAccessMatch[1];
                const method = arrayAccessMatch[2];
                const fullLine = actualLine; // Keep original line
                const beforeCode = `${varName}.${method}`; // Exact match from actualLine
                const afterCode = `${varName}?.${method}`;
                
                // Find the exact position in the full line
                const beforeIndex = fullLine.indexOf(beforeCode);
                
                if (beforeIndex !== -1) {
                    const fullLineAfter = fullLine.substring(0, beforeIndex) + 
                                         afterCode + 
                                         fullLine.substring(beforeIndex + beforeCode.length);
                    
                    issues.push({
                        severity: 'major',
                        file: fileDiff.file,
                        lineRange: `${line}`,
                        lineNumber: line,
                        originalLine: fullLine,
                        issue: 'Array/object access without null/undefined check',
                        fix: 'Add null/undefined guard before accessing array methods or object properties',
                        category: 'Functionality & Correctness',
                        beforeCode: beforeCode, // Exact problematic code
                        afterCode: afterCode, // Exact suggested replacement
                        fullLineBefore: fullLine,
                        fullLineAfter: fullLineAfter,
                        highlightStartBefore: beforeIndex,
                        highlightEndBefore: beforeIndex + beforeCode.length,
                        highlightStart: beforeIndex,
                        highlightEnd: beforeIndex + afterCode.length
                    });
                }
            }
        }

        // Check for missing error handling in async code
        const asyncMatch = actualLine.match(/(await\s+\w+\([^)]*\))/);
        if (asyncMatch && !actualLine.match(/try\s*\{|catch\s*\(/)) {
            const context = fileDiff.diff.substring(Math.max(0, fileDiff.diff.indexOf(code) - 500), fileDiff.diff.indexOf(code) + 500);
            if (!context.match(/try\s*\{|catch\s*\(/)) {
                const asyncCall = asyncMatch[1]; // Use from actualLine
                const fullLine = actualLine;
                const beforeIndex = fullLine.indexOf(asyncCall);
                
                if (beforeIndex !== -1) {
                    // For multi-line replacements, we show the full suggested code
                    const afterCode = `try {\n  ${asyncCall}\n} catch (error) {\n  // Handle error\n  logger.error(error);\n}`;
                    
                    issues.push({
                        severity: 'major',
                        file: fileDiff.file,
                        lineRange: `${line}`,
                        lineNumber: line,
                        originalLine: fullLine,
                        issue: 'Async operation without error handling',
                        fix: 'Wrap async calls in try-catch blocks or use .catch() for promise chains',
                        category: 'Functionality & Correctness',
                        beforeCode: asyncCall, // Exact problematic code
                        afterCode: afterCode, // Suggested replacement
                        fullLineBefore: fullLine,
                        highlightStartBefore: beforeIndex,
                        highlightEndBefore: beforeIndex + asyncCall.length
                    });
                }
            }
        }

        return issues;
    }

    // 4. Readability & Naming
    private evaluateReadabilityNaming(fileDiff: FileDiff, code: string, line: number, actualLine: string, hunkStart: number, hunkEnd: number): ReviewIssue[] {
        const issues: ReviewIssue[] = [];
        
        // Check for single-letter variables (except loop counters)
        const singleLetterVarMatch = actualLine.match(/\b([a-z])\s*[:=]/gi);
        if (singleLetterVarMatch && !actualLine.match(/for\s*\(/)) {
            const fullLine = actualLine;
            const match = actualLine.match(/\b([a-z])\s*[:=]/i);
            if (match) {
                const varName = match[1];
                const beforeCode = match[0];
                const beforeIndex = fullLine.indexOf(beforeCode);
                
                if (beforeIndex !== -1) {
                    // Suggest descriptive name
                    const afterCode = beforeCode.replace(varName, `descriptiveName`);
                    const fullLineAfter = fullLine.substring(0, beforeIndex) + 
                                         afterCode + 
                                         fullLine.substring(beforeIndex + beforeCode.length);
                    
                    issues.push({
                        severity: 'enhancement',
                        file: fileDiff.file,
                        lineRange: `${line}`,
                        lineNumber: line,
                        originalLine: fullLine,
                        issue: 'Single-letter variable name reduces code clarity',
                        fix: 'Use descriptive variable names that convey intent (e.g., `userData` instead of `d`)',
                        category: 'Readability & Naming',
                        beforeCode: beforeCode,
                        afterCode: afterCode,
                        fullLineBefore: fullLine,
                        fullLineAfter: fullLineAfter,
                        highlightStartBefore: beforeIndex,
                        highlightEndBefore: beforeIndex + beforeCode.length,
                        highlightStart: beforeIndex,
                        highlightEnd: beforeIndex + afterCode.length
                    });
                }
            }
        }

        // Check for unclear function names
        const shortFunctionMatch = actualLine.match(/(function\s+([a-z]{1,3})\s*\(|const\s+([a-z]{1,3})\s*=\s*\()/);
        if (shortFunctionMatch) {
            const fullLine = actualLine;
            const beforeCode = shortFunctionMatch[1];
            const beforeIndex = fullLine.indexOf(beforeCode);
            
            if (beforeIndex !== -1) {
                // Suggest descriptive function name
                const afterCode = beforeCode.replace(/([a-z]{1,3})/, 'descriptiveFunctionName');
                const fullLineAfter = fullLine.substring(0, beforeIndex) + 
                                     afterCode + 
                                     fullLine.substring(beforeIndex + beforeCode.length);
                
                issues.push({
                    severity: 'minor',
                    file: fileDiff.file,
                    lineRange: `${line}`,
                    lineNumber: line,
                    originalLine: fullLine,
                    issue: 'Function name is too short or unclear',
                    fix: 'Use verb-noun pattern for function names (e.g., `calculateTotal`, `fetchUserData`)',
                    category: 'Readability & Naming',
                    beforeCode: beforeCode,
                    afterCode: afterCode,
                    fullLineBefore: fullLine,
                    fullLineAfter: fullLineAfter,
                    highlightStartBefore: beforeIndex,
                    highlightEndBefore: beforeIndex + beforeCode.length,
                    highlightStart: beforeIndex,
                    highlightEnd: beforeIndex + afterCode.length
                });
            }
        }

        return issues;
    }

    // 5. Best Practices & Patterns
    private evaluateBestPractices(fileDiff: FileDiff, code: string, line: number, actualLine: string, hunkStart: number, hunkEnd: number): ReviewIssue[] {
        const issues: ReviewIssue[] = [];
        
        // Check for console statements
        if (code.match(/console\.(log|debug|warn|error|info)/)) {
            const match = actualLine.match(/(console\.(log|debug|warn|error|info)\([^)]*\))/);
            if (match) {
                const consoleCall = match[1]; // Use from actualLine, not code
                const loggerName = fileDiff.file.includes('ts') || fileDiff.file.includes('tsx') ? 'logger' : 'logger';
                const fullLine = actualLine; // Keep original line with all whitespace
                const afterCode = consoleCall.replace(/console\.(log|debug|warn|error|info)/, `${loggerName}.info`);
                
                // Find the exact position in the full line
                const beforeIndex = fullLine.indexOf(consoleCall);
                
                if (beforeIndex !== -1) {
                    const fullLineAfter = fullLine.substring(0, beforeIndex) + 
                                         afterCode + 
                                         fullLine.substring(beforeIndex + consoleCall.length);
                    
                    issues.push({
                        severity: 'minor',
                        file: fileDiff.file,
                        lineRange: `${line}`,
                        lineNumber: line,
                        originalLine: fullLine,
                        issue: 'Console statement in production code',
                        fix: 'Replace with proper logging framework (e.g., winston, pino, or framework-specific logger)',
                        category: 'Best Practices & Patterns',
                        beforeCode: consoleCall, // Exact problematic code
                        afterCode: afterCode, // Exact suggested replacement
                        fullLineBefore: fullLine,
                        fullLineAfter: fullLineAfter,
                        highlightStartBefore: beforeIndex,
                        highlightEndBefore: beforeIndex + consoleCall.length,
                        highlightStart: beforeIndex,
                        highlightEnd: beforeIndex + afterCode.length
                    });
                }
            }
        }

        // Check for magic numbers
        const magicNumberMatch = actualLine.match(/\b(\d{3,})\b/);
        if (magicNumberMatch && !actualLine.match(/(px|ms|s|kb|mb|version|id|code)/i)) {
            const fullLine = actualLine;
            const magicNumber = magicNumberMatch[1];
            const beforeCode = magicNumber;
            const beforeIndex = fullLine.indexOf(beforeCode);
            
            if (beforeIndex !== -1) {
                // Suggest named constant
                const afterCode = `MAX_VALUE`; // Suggest descriptive constant name
                const fullLineAfter = fullLine.substring(0, beforeIndex) + 
                                     afterCode + 
                                     fullLine.substring(beforeIndex + beforeCode.length);
                
                issues.push({
                    severity: 'enhancement',
                    file: fileDiff.file,
                    lineRange: `${line}`,
                    lineNumber: line,
                    originalLine: fullLine,
                    issue: 'Magic number detected',
                    fix: 'Extract to named constant with descriptive name (e.g., `const MAX_RETRY_ATTEMPTS = 3`)',
                    category: 'Best Practices & Patterns',
                    beforeCode: beforeCode,
                    afterCode: afterCode,
                    fullLineBefore: fullLine,
                    fullLineAfter: fullLineAfter,
                    highlightStartBefore: beforeIndex,
                    highlightEndBefore: beforeIndex + beforeCode.length,
                    highlightStart: beforeIndex,
                    highlightEnd: beforeIndex + afterCode.length
                });
            }
        }

        return issues;
    }

    // 6. Test Coverage & Quality
    private evaluateTestCoverage(fileDiff: FileDiff, code: string, line: number, actualLine: string, hunkStart: number, hunkEnd: number): ReviewIssue[] {
        const issues: ReviewIssue[] = [];
        
        // If this is a test file, check test quality
        if (fileDiff.file.match(/\.(test|spec)\.(ts|js|tsx|jsx)$/)) {
            const testMatch = actualLine.match(/(it\s*\(|test\s*\([^)]*\))/);
            if (testMatch && !actualLine.match(/expect|assert|should/)) {
                const fullLine = actualLine;
                const beforeCode = testMatch[1];
                const beforeIndex = fullLine.indexOf(beforeCode);
                
                if (beforeIndex !== -1) {
                    // Suggest adding assertion
                    const afterCode = beforeCode + '\n    expect(result).toBeDefined();';
                    const fullLineAfter = fullLine + '\n    expect(result).toBeDefined();';
                    
                    issues.push({
                        severity: 'major',
                        file: fileDiff.file,
                        lineRange: `${line}`,
                        lineNumber: line,
                        originalLine: fullLine,
                        issue: 'Test case without assertions',
                        fix: 'Add expect/assert statements to verify expected behavior',
                        category: 'Test Coverage & Quality',
                        beforeCode: beforeCode,
                        afterCode: afterCode,
                        fullLineBefore: fullLine,
                        fullLineAfter: fullLineAfter,
                        highlightStartBefore: beforeIndex,
                        highlightEndBefore: beforeIndex + beforeCode.length
                    });
                }
            }
        } else {
            // For non-test files, check if corresponding test file exists
            // This would require file system access - skip for now
        }

        return issues;
    }

    // 7. Standardization & Style
    private evaluateStandardizationStyle(fileDiff: FileDiff, code: string, line: number, actualLine: string, hunkStart: number, hunkEnd: number): ReviewIssue[] {
        const issues: ReviewIssue[] = [];
        
        // Check for inconsistent indentation (mixing tabs and spaces)
        if (actualLine.match(/^\s+/) && (actualLine.includes('\t') || fileDiff.diff.includes('\t')) && actualLine.includes('    ')) {
            const fullLine = actualLine;
            // Find the indentation part
            const indentMatch = fullLine.match(/^(\s+)/);
            if (indentMatch) {
                const beforeCode = indentMatch[1];
                const beforeIndex = 0;
                // Suggest using spaces consistently (4 spaces)
                const spacesCount = Math.floor(beforeCode.length / (beforeCode.includes('\t') ? 4 : 1)) * 4;
                const afterCode = ' '.repeat(spacesCount);
                const fullLineAfter = afterCode + fullLine.trimStart();
                
                issues.push({
                    severity: 'enhancement',
                    file: fileDiff.file,
                    lineRange: `${line}`,
                    lineNumber: line,
                    originalLine: fullLine,
                    issue: 'Mixed indentation (tabs and spaces)',
                    fix: 'Use consistent indentation throughout the file (configure editor/ESLint)',
                    category: 'Standardization & Style',
                    beforeCode: beforeCode,
                    afterCode: afterCode,
                    fullLineBefore: fullLine,
                    fullLineAfter: fullLineAfter,
                    highlightStartBefore: beforeIndex,
                    highlightEndBefore: beforeCode.length,
                    highlightStart: beforeIndex,
                    highlightEnd: afterCode.length
                });
            }
        }

        return issues;
    }

    // 8. Documentation & Comments
    private evaluateDocumentation(fileDiff: FileDiff, code: string, line: number, actualLine: string, hunkStart: number, hunkEnd: number): ReviewIssue[] {
        const issues: ReviewIssue[] = [];
        
        // Check for exported functions without JSDoc
        const exportMatch = actualLine.match(/(export\s+(function|const|class)\s+(\w+))/);
        if (exportMatch && !actualLine.match(/\/\*\*|\/\/\s*@/)) {
            const context = fileDiff.diff.substring(Math.max(0, fileDiff.diff.indexOf(code) - 300), fileDiff.diff.indexOf(code));
            if (!context.match(/\/\*\*|@param|@returns/)) {
                const fullLine = actualLine;
                const exportStatement = exportMatch[1];
                const name = exportMatch[3];
                const beforeCode = exportStatement;
                const beforeIndex = fullLine.indexOf(beforeCode);
                
                if (beforeIndex !== -1) {
                    // Suggest adding JSDoc
                    const afterCode = `/**\n * ${name} description\n * @param {type} param - parameter description\n * @returns {type} return description\n */\n${exportStatement}`;
                    const fullLineAfter = `/**\n * ${name} description\n * @param {type} param - parameter description\n * @returns {type} return description\n */\n${fullLine}`;
                    
                    issues.push({
                        severity: 'enhancement',
                        file: fileDiff.file,
                        lineRange: `${line}`,
                        lineNumber: line,
                        originalLine: fullLine,
                        issue: 'Exported function/class without documentation',
                        fix: 'Add JSDoc comments describing parameters, return values, and usage',
                        category: 'Documentation & Comments',
                        beforeCode: beforeCode,
                        afterCode: afterCode,
                        fullLineBefore: fullLine,
                        fullLineAfter: fullLineAfter,
                        highlightStartBefore: beforeIndex,
                        highlightEndBefore: beforeIndex + beforeCode.length
                    });
                }
            }
        }

        return issues;
    }

    // 9. Security & Compliance
    private evaluateSecurityCompliance(fileDiff: FileDiff, code: string, line: number, actualLine: string, hunkStart: number, hunkEnd: number): ReviewIssue[] {
        const issues: ReviewIssue[] = [];
        
        // Check for hardcoded credentials
        const credentialMatch = actualLine.match(/((password|secret|api[_-]?key|token|credential)\s*[:=]\s*)(['"][^'"]{8,}['"])/i);
        if (credentialMatch) {
            const fullMatch = credentialMatch[0]; // Use from actualLine
            const keyPart = credentialMatch[1];
            const varName = credentialMatch[2]?.toUpperCase().replace(/[_-]/g, '_') || 'SECRET';
            const fullLine = actualLine; // Keep original line
            const afterCode = `${keyPart}process.env.${varName} || ''`;
            
            // Find the exact position in the full line
            const beforeIndex = fullLine.indexOf(fullMatch);
            
            if (beforeIndex !== -1) {
                const fullLineAfter = fullLine.substring(0, beforeIndex) + 
                                     afterCode + 
                                     fullLine.substring(beforeIndex + fullMatch.length);
                
                issues.push({
                    severity: 'critical',
                    file: fileDiff.file,
                    lineRange: `${line}`,
                    lineNumber: line,
                    originalLine: fullLine,
                    issue: 'Hardcoded credential detected',
                    fix: 'Move to environment variables or secure credential management system (e.g., AWS Secrets Manager, HashiCorp Vault)',
                    category: 'Security & Compliance',
                    beforeCode: fullMatch, // Exact problematic code
                    afterCode: afterCode, // Exact suggested replacement
                    fullLineBefore: fullLine,
                    fullLineAfter: fullLineAfter,
                    highlightStartBefore: beforeIndex,
                    highlightEndBefore: beforeIndex + fullMatch.length,
                    highlightStart: beforeIndex,
                    highlightEnd: beforeIndex + afterCode.length
                });
            }
        }

        // Check for SQL injection risks
        const sqlMatch = actualLine.match(/(query|execute)\s*\([^)]*\$\{[^}]+\}[^)]*\)/);
        if (sqlMatch && !actualLine.match(/prepare|parameter|bind/)) {
            const fullLine = actualLine;
            const beforeCode = sqlMatch[0];
            const beforeIndex = fullLine.indexOf(beforeCode);
            
            if (beforeIndex !== -1) {
                const afterCode = beforeCode.replace(/\$\{(\w+)\}/g, '?') + ' // Use parameterized query';
                const fullLineAfter = fullLine.substring(0, beforeIndex) + 
                                     afterCode + 
                                     fullLine.substring(beforeIndex + beforeCode.length);
                
                issues.push({
                    severity: 'critical',
                    file: fileDiff.file,
                    lineRange: `${line}`,
                    lineNumber: line,
                    originalLine: fullLine,
                    issue: 'Potential SQL injection vulnerability',
                    fix: 'Use parameterized queries or prepared statements instead of string interpolation',
                    category: 'Security & Compliance',
                    beforeCode: beforeCode,
                    afterCode: afterCode,
                    fullLineBefore: fullLine,
                    fullLineAfter: fullLineAfter,
                    highlightStartBefore: beforeIndex,
                    highlightEndBefore: beforeIndex + beforeCode.length,
                    highlightStart: beforeIndex,
                    highlightEnd: beforeIndex + afterCode.length
                });
            }
        }

        // Check for XSS vulnerabilities
        const xssMatch = actualLine.match(/(innerHTML|dangerouslySetInnerHTML)\s*=\s*([^;]+)/);
        if (xssMatch && actualLine.match(/\$\{|`/)) {
            const fullLine = actualLine;
            const beforeCode = xssMatch[0];
            const beforeIndex = fullLine.indexOf(beforeCode);
            
            if (beforeIndex !== -1) {
                const prop = xssMatch[1];
                const afterCode = beforeCode.replace(/innerHTML|dangerouslySetInnerHTML/, 'textContent').replace(/\$\{(\w+)\}/g, (match: string, varName: string) => `escapeHtml(${varName})`);
                const fullLineAfter = fullLine.substring(0, beforeIndex) + 
                                     afterCode + 
                                     fullLine.substring(beforeIndex + beforeCode.length);
                
                issues.push({
                    severity: 'critical',
                    file: fileDiff.file,
                    lineRange: `${line}`,
                    lineNumber: line,
                    originalLine: fullLine,
                    issue: 'Potential XSS vulnerability from unescaped HTML',
                    fix: 'Use textContent or properly sanitize/escape user input before rendering',
                    category: 'Security & Compliance',
                    beforeCode: beforeCode,
                    afterCode: afterCode,
                    fullLineBefore: fullLine,
                    fullLineAfter: fullLineAfter,
                    highlightStartBefore: beforeIndex,
                    highlightEndBefore: beforeIndex + beforeCode.length,
                    highlightStart: beforeIndex,
                    highlightEnd: beforeIndex + afterCode.length
                });
            }
        }

        // Check for eval usage
        const evalMatch = actualLine.match(/(eval\s*\([^)]+\))/);
        if (evalMatch) {
            const fullLine = actualLine;
            const beforeCode = evalMatch[1];
            const beforeIndex = fullLine.indexOf(beforeCode);
            
            if (beforeIndex !== -1) {
                const afterCode = 'JSON.parse(...) // or use a safer parsing method';
                
                issues.push({
                    severity: 'critical',
                    file: fileDiff.file,
                    lineRange: `${line}`,
                    lineNumber: line,
                    originalLine: fullLine,
                    issue: 'Use of eval() creates security and performance risks',
                    fix: 'Refactor to use safer alternatives (JSON.parse, Function constructor with validation, or proper parsing)',
                    category: 'Security & Compliance',
                    beforeCode: beforeCode,
                    afterCode: afterCode,
                    fullLineBefore: fullLine,
                    highlightStartBefore: beforeIndex,
                    highlightEndBefore: beforeIndex + beforeCode.length
                });
            }
        }

        return issues;
    }

    // 10. Performance & Scalability
    private evaluatePerformanceScalability(fileDiff: FileDiff, code: string, line: number, actualLine: string, hunkStart: number, hunkEnd: number): ReviewIssue[] {
        const issues: ReviewIssue[] = [];
        
        // Check for N+1 query pattern
        const nPlusOneMatch = actualLine.match(/(\.map\s*\([^)]*=>[^)]*await|for\s*\([^)]*await)/);
        if (nPlusOneMatch) {
            const context = fileDiff.diff.substring(Math.max(0, fileDiff.diff.indexOf(code) - 500), fileDiff.diff.indexOf(code) + 500);
            if (context.match(/await.*\(/g)?.length || 0 > 2) {
                const fullLine = actualLine;
                const beforeCode = nPlusOneMatch[1];
                const beforeIndex = fullLine.indexOf(beforeCode);
                
                if (beforeIndex !== -1) {
                    // Suggest using Promise.all
                    const afterCode = beforeCode.replace(/\.map\s*\(/, '.map(').replace(/for\s*\(/, 'Promise.all([') + '])';
                    const fullLineAfter = fullLine.substring(0, beforeIndex) + 
                                         afterCode + 
                                         fullLine.substring(beforeIndex + beforeCode.length);
                    
                    issues.push({
                        severity: 'major',
                        file: fileDiff.file,
                        lineRange: `${hunkStart}-${hunkEnd}`,
                        lineNumber: line,
                        originalLine: fullLine,
                        issue: 'Potential N+1 query pattern in loop',
                        fix: 'Batch database queries or use Promise.all() to parallelize async operations',
                        category: 'Performance & Scalability',
                        beforeCode: beforeCode,
                        afterCode: afterCode,
                        fullLineBefore: fullLine,
                        fullLineAfter: fullLineAfter,
                        highlightStartBefore: beforeIndex,
                        highlightEndBefore: beforeIndex + beforeCode.length,
                        highlightStart: beforeIndex,
                        highlightEnd: beforeIndex + afterCode.length
                    });
                }
            }
        }

        // Check for inefficient array operations
        const chainedArrayMatch = actualLine.match(/(\.filter\s*\([^)]*\)\s*\.\s*filter\s*\(|\.map\s*\([^)]*\)\s*\.\s*map\s*\()/);
        if (chainedArrayMatch) {
            const fullLine = actualLine;
            const beforeCode = chainedArrayMatch[1];
            const beforeIndex = fullLine.indexOf(beforeCode);
            
            if (beforeIndex !== -1) {
                // Suggest combining into single operation
                const afterCode = beforeCode.replace(/\.(filter|map)\s*\([^)]*\)\s*\.\s*(filter|map)\s*\(/, '.$1(');
                const fullLineAfter = fullLine.substring(0, beforeIndex) + 
                                     afterCode + 
                                     fullLine.substring(beforeIndex + beforeCode.length);
                
                issues.push({
                    severity: 'minor',
                    file: fileDiff.file,
                    lineRange: `${line}`,
                    lineNumber: line,
                    originalLine: fullLine,
                    issue: 'Multiple chained array operations can be optimized',
                    fix: 'Combine filter/map operations into a single pass to reduce iterations',
                    category: 'Performance & Scalability',
                    beforeCode: beforeCode,
                    afterCode: afterCode,
                    fullLineBefore: fullLine,
                    fullLineAfter: fullLineAfter,
                    highlightStartBefore: beforeIndex,
                    highlightEndBefore: beforeIndex + beforeCode.length,
                    highlightStart: beforeIndex,
                    highlightEnd: beforeIndex + afterCode.length
                });
            }
        }

        return issues;
    }

    // 11. Observability & Logging
    private evaluateObservabilityLogging(fileDiff: FileDiff, code: string, line: number, actualLine: string, hunkStart: number, hunkEnd: number): ReviewIssue[] {
        const issues: ReviewIssue[] = [];
        
        // Check for error handling without logging
        const catchMatch = actualLine.match(/(catch\s*\([^)]*\)\s*\{[^}]*\})/);
        if (catchMatch && !actualLine.match(/log|logger|console|error\(/)) {
            const fullLine = actualLine;
            const beforeCode = catchMatch[1];
            const beforeIndex = fullLine.indexOf(beforeCode);
            
            if (beforeIndex !== -1) {
                // Suggest adding logging
                const afterCode = beforeCode.replace(/\{([^}]*)\}/, '{ logger.error(error, { context: "operation" }); $1 }');
                const fullLineAfter = fullLine.substring(0, beforeIndex) + 
                                     afterCode + 
                                     fullLine.substring(beforeIndex + beforeCode.length);
                
                issues.push({
                    severity: 'minor',
                    file: fileDiff.file,
                    lineRange: `${line}`,
                    lineNumber: line,
                    originalLine: fullLine,
                    issue: 'Error caught but not logged',
                    fix: 'Add structured logging with context (error message, stack trace, relevant variables)',
                    category: 'Observability & Logging',
                    beforeCode: beforeCode,
                    afterCode: afterCode,
                    fullLineBefore: fullLine,
                    fullLineAfter: fullLineAfter,
                    highlightStartBefore: beforeIndex,
                    highlightEndBefore: beforeIndex + beforeCode.length,
                    highlightStart: beforeIndex,
                    highlightEnd: beforeIndex + afterCode.length
                });
            }
        }

        return issues;
    }

    // 12. Accessibility & Internationalization
    private evaluateAccessibilityI18n(fileDiff: FileDiff, code: string, line: number, actualLine: string, hunkStart: number, hunkEnd: number): ReviewIssue[] {
        const issues: ReviewIssue[] = [];
        
        // Check for hardcoded strings in UI code
        const hardcodedStringMatch = actualLine.match(/(['"])([A-Z][^'"]{10,})\1/);
        if ((fileDiff.file.match(/\.(tsx|jsx|vue)$/) || fileDiff.file.includes('component')) && 
            hardcodedStringMatch && 
            !actualLine.match(/i18n|t\(|translate|getText/)) {
            const fullLine = actualLine;
            const beforeCode = hardcodedStringMatch[0];
            const stringValue = hardcodedStringMatch[2];
            const beforeIndex = fullLine.indexOf(beforeCode);
            
            if (beforeIndex !== -1) {
                // Suggest using i18n
                const afterCode = `t('${stringValue.toLowerCase().replace(/\s+/g, '.')}')`;
                const fullLineAfter = fullLine.substring(0, beforeIndex) + 
                                     afterCode + 
                                     fullLine.substring(beforeIndex + beforeCode.length);
                
                issues.push({
                    severity: 'enhancement',
                    file: fileDiff.file,
                    lineRange: `${line}`,
                    lineNumber: line,
                    originalLine: fullLine,
                    issue: 'Hardcoded user-facing string without i18n',
                    fix: 'Externalize string to i18n system for localization support',
                    category: 'Accessibility & Internationalization',
                    beforeCode: beforeCode,
                    afterCode: afterCode,
                    fullLineBefore: fullLine,
                    fullLineAfter: fullLineAfter,
                    highlightStartBefore: beforeIndex,
                    highlightEndBefore: beforeIndex + beforeCode.length,
                    highlightStart: beforeIndex,
                    highlightEnd: beforeIndex + afterCode.length
                });
            }
        }

        // Check for missing alt text on images
        const imgMatch = actualLine.match(/(<img[^>]*>)/);
        if (imgMatch && !actualLine.match(/alt\s*=/)) {
            const fullLine = actualLine;
            const beforeCode = imgMatch[1];
            const beforeIndex = fullLine.indexOf(beforeCode);
            
            if (beforeIndex !== -1) {
                // Suggest adding alt attribute
                const afterCode = beforeCode.replace(/>/, ' alt="Descriptive text" />');
                const fullLineAfter = fullLine.substring(0, beforeIndex) + 
                                     afterCode + 
                                     fullLine.substring(beforeIndex + beforeCode.length);
                
                issues.push({
                    severity: 'minor',
                    file: fileDiff.file,
                    lineRange: `${line}`,
                    lineNumber: line,
                    originalLine: fullLine,
                    issue: 'Image element missing alt attribute',
                    fix: 'Add descriptive alt text for screen readers and accessibility compliance',
                    category: 'Accessibility & Internationalization',
                    beforeCode: beforeCode,
                    afterCode: afterCode,
                    fullLineBefore: fullLine,
                    fullLineAfter: fullLineAfter,
                    highlightStartBefore: beforeIndex,
                    highlightEndBefore: beforeIndex + beforeCode.length,
                    highlightStart: beforeIndex,
                    highlightEnd: beforeIndex + afterCode.length
                });
            }
        }

        return issues;
    }

    // 13. CI/CD & DevOps
    private evaluateCICDDevOps(fileDiff: FileDiff, code: string, line: number, actualLine: string, hunkStart: number, hunkEnd: number): ReviewIssue[] {
        const issues: ReviewIssue[] = [];
        
        // Check for hardcoded environment-specific values
        const hardcodedHostMatch = actualLine.match(/((localhost|127\.0\.0\.1|0\.0\.0\.0):\d+)/);
        if (hardcodedHostMatch && fileDiff.file.match(/\.(ts|js)$/)) {
            const fullLine = actualLine;
            const beforeCode = hardcodedHostMatch[1];
            const beforeIndex = fullLine.indexOf(beforeCode);
            
            if (beforeIndex !== -1) {
                // Suggest using environment variable
                const afterCode = `process.env.API_HOST || '${beforeCode}'`;
                const fullLineAfter = fullLine.substring(0, beforeIndex) + 
                                     afterCode + 
                                     fullLine.substring(beforeIndex + beforeCode.length);
                
                issues.push({
                    severity: 'minor',
                    file: fileDiff.file,
                    lineRange: `${line}`,
                    lineNumber: line,
                    originalLine: fullLine,
                    issue: 'Hardcoded host/port may break in different environments',
                    fix: 'Use environment variables or configuration files for environment-specific values',
                    category: 'CI/CD & DevOps',
                    beforeCode: beforeCode,
                    afterCode: afterCode,
                    fullLineBefore: fullLine,
                    fullLineAfter: fullLineAfter,
                    highlightStartBefore: beforeIndex,
                    highlightEndBefore: beforeIndex + beforeCode.length,
                    highlightStart: beforeIndex,
                    highlightEnd: beforeIndex + afterCode.length
                });
            }
        }

        return issues;
    }

    // 14. AI-Assisted Code Review
    private evaluateAIAssistedCode(fileDiff: FileDiff, code: string, line: number, actualLine: string, hunkStart: number, hunkEnd: number): ReviewIssue[] {
        const issues: ReviewIssue[] = [];
        
        // Check for overly generic variable names that might indicate AI-generated code
        const genericVarMatch = actualLine.match(/\b(data|result|value|item|obj|arr)\s*[:=]/i);
        if (genericVarMatch && 
            (fileDiff.diff.match(/\b(data|result|value|item|obj|arr)\b/gi)?.length || 0) > 5) {
            const fullLine = actualLine;
            const beforeCode = genericVarMatch[0];
            const varName = genericVarMatch[1];
            const beforeIndex = fullLine.indexOf(beforeCode);
            
            if (beforeIndex !== -1) {
                // Suggest more descriptive name based on context
                const descriptiveName = varName === 'data' ? 'userData' : 
                                      varName === 'result' ? 'operationResult' :
                                      varName === 'value' ? 'computedValue' :
                                      varName === 'item' ? 'listItem' :
                                      varName === 'obj' ? 'configObject' : 'itemsArray';
                const afterCode = beforeCode.replace(varName, descriptiveName);
                const fullLineAfter = fullLine.substring(0, beforeIndex) + 
                                     afterCode + 
                                     fullLine.substring(beforeIndex + beforeCode.length);
                
                issues.push({
                    severity: 'enhancement',
                    file: fileDiff.file,
                    lineRange: `${hunkStart}-${hunkEnd}`,
                    lineNumber: line,
                    originalLine: fullLine,
                    issue: 'Generic variable names may indicate need for more descriptive naming',
                    fix: 'Use domain-specific names that clearly convey the variable\'s purpose and context',
                    category: 'AI-Assisted Code Review',
                    beforeCode: beforeCode,
                    afterCode: afterCode,
                    fullLineBefore: fullLine,
                    fullLineAfter: fullLineAfter,
                    highlightStartBefore: beforeIndex,
                    highlightEndBefore: beforeIndex + beforeCode.length,
                    highlightStart: beforeIndex,
                    highlightEnd: beforeIndex + afterCode.length
                });
            }
        }

        return issues;
    }

    // File-level analysis
    private analyzeFileLevel(fileDiff: FileDiff): ReviewIssue[] {
        const issues: ReviewIssue[] = [];
        
        // Large file changes
        if (fileDiff.additions > 500) {
            issues.push({
                severity: 'minor',
                file: fileDiff.file,
                lineRange: 'file-level',
                lineNumber: 0,
                originalLine: '',
                issue: `Large change (${fileDiff.additions} additions) may be difficult to review`,
                fix: 'Consider splitting into smaller, focused commits for better reviewability',
                category: 'Complexity & Maintainability',
                beforeCode: `File with ${fileDiff.additions} additions`,
                afterCode: 'Split into smaller commits'
            });
        }

        // Binary files
        if (fileDiff.additions === 0 && fileDiff.deletions === 0 && fileDiff.diff.length > 100) {
            issues.push({
                severity: 'enhancement',
                file: fileDiff.file,
                lineRange: 'file-level',
                lineNumber: 0,
                originalLine: '',
                issue: 'Binary file change detected',
                fix: 'Ensure binary assets are properly versioned and optimized',
                category: 'Best Practices & Patterns',
                beforeCode: 'Binary file change',
                afterCode: 'Use proper versioning and optimization'
            });
        }

        return issues;
    }

    private identifyHighlights(fileDiff: FileDiff): string[] {
        const highlights: string[] = [];
        
        // Check for good practices
        if (fileDiff.diff.includes('try') && fileDiff.diff.includes('catch')) {
            highlights.push(`Proper error handling in ${fileDiff.file}`);
        }
        
        if (fileDiff.diff.match(/\/\*\*[\s\S]*?\*\//) || fileDiff.diff.match(/\/\/\s*@param/)) {
            highlights.push(`Well-documented code in ${fileDiff.file}`);
        }
        
        if (fileDiff.diff.includes('test') || fileDiff.diff.includes('spec')) {
            highlights.push(`Test coverage included for ${fileDiff.file}`);
        }
        
        if (fileDiff.diff.includes('const ') && !fileDiff.diff.includes('let ')) {
            highlights.push(`Consistent use of const in ${fileDiff.file}`);
        }

        return highlights;
    }

    private categorizeIssues(issues: ReviewIssue[]): {
        critical: ReviewIssue[];
        major: ReviewIssue[];
        minor: ReviewIssue[];
        enhancement: ReviewIssue[];
    } {
        return {
            critical: issues.filter(i => i.severity === 'critical'),
            major: issues.filter(i => i.severity === 'major'),
            minor: issues.filter(i => i.severity === 'minor'),
            enhancement: issues.filter(i => i.severity === 'enhancement')
        };
    }
}
