package com.wecode.service;

import com.wecode.domain.entity.Project;
import com.wecode.domain.entity.ProjectFile;
import com.wecode.domain.entity.User;
import com.wecode.domain.enums.FileNodeType;
import com.wecode.repository.ProjectFileRepository;
import java.util.Locale;
import org.springframework.stereotype.Service;

@Service
public class StarterTemplateService {

    private final ProjectFileRepository projectFileRepository;

    public StarterTemplateService(ProjectFileRepository projectFileRepository) {
        this.projectFileRepository = projectFileRepository;
    }

    public void seedProjectFiles(Project project, User owner) {
        String lang = project.getPrimaryLanguage() == null
                ? "typescript"
                : project.getPrimaryLanguage().toLowerCase(Locale.ROOT);

        ProjectFile readme = new ProjectFile();
        readme.setProject(project);
        readme.setName("README.md");
        readme.setNodeType(FileNodeType.FILE);
        readme.setLanguage("markdown");
        readme.setUpdatedByUser(owner);
        readme.setContent("# " + project.getName() + "\n\n"
                + (project.getDescription().isBlank()
                ? "Collaborative workspace created with WeCode.\n"
                : project.getDescription() + "\n")
                + "\n## Getting started\n"
                + "- Share the room invite code to edit simultaneously.\n"
                + "- Use the Assistant tab to explain, debug, or optimize code.\n");
        projectFileRepository.save(readme);

        ProjectFile srcFolder = new ProjectFile();
        srcFolder.setProject(project);
        srcFolder.setName("src");
        srcFolder.setNodeType(FileNodeType.FOLDER);
        srcFolder.setUpdatedByUser(owner);
        ProjectFile savedSrcFolder = projectFileRepository.save(srcFolder);

        ProjectFile entry = new ProjectFile();
        entry.setProject(project);
        entry.setParent(savedSrcFolder);
        entry.setNodeType(FileNodeType.FILE);
        entry.setUpdatedByUser(owner);

        switch (lang) {
            case "python" -> {
                entry.setName("main.py");
                entry.setLanguage("python");
                entry.setContent("""
                        def greet(name: str) -> str:
                            return f"Hello, {name}! Welcome to WeCode."

                        if __name__ == "__main__":
                            print(greet("team"))
                        """);
            }
            case "java" -> {
                entry.setName("Main.java");
                entry.setLanguage("java");
                entry.setContent("""
                        public class Main {
                            public static void main(String[] args) {
                                System.out.println("Hello from WeCode (Java)!");
                            }
                        }
                        """);
            }
            case "html" -> {
                entry.setName("index.html");
                entry.setLanguage("html");
                entry.setContent("""
                        <!doctype html>
                        <html lang="en">
                          <head>
                            <meta charset="UTF-8" />
                            <title>WeCode Preview</title>
                          </head>
                          <body>
                            <h1>Hello from WeCode</h1>
                            <p>Edit this file collaboratively and click Run to preview.</p>
                          </body>
                        </html>
                        """);
            }
            case "javascript" -> {
                entry.setName("index.js");
                entry.setLanguage("javascript");
                entry.setContent("""
                        function sum(values) {
                          return values.reduce((acc, n) => acc + n, 0);
                        }

                        console.log("WeCode ready:", sum([10, 20, 30]));
                        """);
            }
            default -> {
                entry.setName("index.ts");
                entry.setLanguage("typescript");
                entry.setContent("""
                        export function greet(name: string): string {
                          return `Hello, ${name}! Welcome to WeCode.`;
                        }

                        console.log(greet("team"));
                        """);
            }
        }
        projectFileRepository.save(entry);
    }
}
