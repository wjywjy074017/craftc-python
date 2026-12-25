import type { LanguageId } from '../shared/types'

export interface LanguageProfile {
  id: LanguageId
  label: string
  mark: string
  badge: string
  description: string
  fileName: string
  runtimeLabel: string
  features: string[]
  ai: {
    explain: string
    comment: string
    generate: string
  }
  starter: string
  /** 额外一键创建的示例文件（如 Python 小海龟绘图示例）。 */
  extras?: Array<{
    fileName: string
    label: string
    content: string
  }>
}

export const TURTLE_DEMO_SOURCE = `"""小海龟绘图示例：用内置 turtle 标准库画一个彩色螺旋。"""
import turtle


def main() -> None:
    screen = turtle.Screen()
    screen.title("CraftC Python · 小海龟绘图")
    screen.bgcolor("#faf9f5")
    pen = turtle.Turtle()
    pen.speed(0)
    pen.width(3)
    colors = ["#b96a44", "#c9805a", "#d9a278", "#8a8c5c", "#7d97ab"]
    for index in range(120):
        pen.pencolor(colors[index % len(colors)])
        pen.forward(index * 2)
        pen.left(59)
    pen.hideturtle()
    turtle.done()


if __name__ == "__main__":
    main()
`

export const STAR_DEMO_SOURCE = `"""小海龟五角星示例：用内置 turtle 标准库画一个五角星。"""
import turtle


def main() -> None:
    screen = turtle.Screen()
    screen.title("CraftC Python · 小海龟五角星")
    screen.bgcolor("#faf9f5")
    pen = turtle.Turtle()
    pen.speed(6)
    pen.pencolor("#b96a44")
    pen.width(4)
    for _ in range(5):
        pen.forward(180)
        pen.right(144)
    pen.hideturtle()
    turtle.done()


if __name__ == "__main__":
    main()
`

export const LANGUAGE_ORDER: LanguageId[] = ['c', 'cpp', 'java', 'python']

export const LANGUAGE_PROFILES: Record<LanguageId, LanguageProfile> = {
  c: {
    id: 'c',
    label: 'C',
    mark: 'C',
    badge: '系统级 · 可控内存',
    description: '适合学习计算机基础、底层程序和需要精确控制内存的项目。',
    fileName: 'main.c',
    runtimeLabel: 'GCC + GDB',
    features: ['C17 编译', 'GDB 断点调试', '原生 PTY 终端'],
    ai: {
      explain: '请用适合初学者理解的中文逐行解释当前 C 文件，并说明指针、数组和内存生命周期。',
      comment: '请按 C 语言习惯添加简洁、必要的中文注释，不改变程序逻辑。',
      generate: '请使用 C17 标准生成一个可在 Windows MinGW 下直接编译运行的单文件示例，包含清晰输入输出。',
    },
    starter: `#include <stdio.h>

int main(void) {
    printf("你好，CraftC Pro C 示例！\\n");
    return 0;
}
`,
  },
  cpp: {
    id: 'cpp',
    label: 'C++',
    mark: 'C++',
    badge: '现代 C++ · STL',
    description: '适合面向对象、算法、STL 和需要较高运行效率的桌面程序。',
    fileName: 'main.cpp',
    runtimeLabel: 'g++ + GDB',
    features: ['现代 C++ / STL', 'g++ 编译链接', 'GDB 断点调试'],
    ai: {
      explain: '请用适合初学者理解的中文解释当前 C++ 文件，并说明类、对象、STL 和资源管理方式。',
      comment: '请按现代 C++ 风格添加简洁中文注释，优先使用 RAII 和标准库习惯，不改变逻辑。',
      generate: '请使用现代 C++17 和标准库生成一个可在 MinGW g++ 下直接编译运行的单文件示例，避免使用 C 风格替代 C++。',
    },
    starter: `#include <iostream>

int main() {
    std::cout << "你好，CraftC Pro C++ 示例！" << std::endl;
    return 0;
}
`,
  },
  java: {
    id: 'java',
    label: 'Java',
    mark: 'J',
    badge: 'JVM · 面向对象',
    description: '适合类与对象、跨平台应用、包结构和需要 JVM 生态的项目。',
    fileName: 'Main.java',
    runtimeLabel: 'OpenJDK 17',
    features: ['javac + JVM', 'Java 类与包', 'JDT 语言服务'],
    ai: {
      explain: '请用适合初学者理解的中文解释当前 Java 文件，并说明类、方法、对象和 JVM 执行过程。',
      comment: '请使用 JavaDoc 风格和简洁中文注释完善当前 Java 文件，不改变逻辑。',
      generate: '请使用 Java 17 标准生成一个包含 public class Main 和 main 方法的单文件示例，确保可在 OpenJDK 17 下直接编译运行。',
    },
    starter: `public class Main {
    public static void main(String[] args) {
        System.out.println("你好，CraftC Pro Java 示例！");
    }
}
`,
  },
  python: {
    id: 'python',
    label: 'Python',
    mark: 'Py',
    badge: 'CPython · 快速原型',
    description: '适合脚本、自动化、AI 原型、绘图练习与学习型项目，内置 turtle / tkinter 并支持交互式 REPL。',
    fileName: 'main.py',
    runtimeLabel: 'CPython 3.12',
    features: ['Python 3.12', 'turtle / tkinter', '交互式 REPL', 'Pyright 语言服务'],
    ai: {
      explain: '请用适合初学者理解的中文解释当前 Python 文件，并说明关键语法、数据结构和执行流程。',
      comment: '请按 Python 风格添加简洁中文注释和必要的类型提示，不改变程序逻辑。',
      generate: '请使用 Python 3.12 生成一个结构清晰、可直接运行的脚本示例，包含中文注释和明确的输入输出。',
    },
    starter: `def main() -> None:
    print("你好，CraftC Pro Python 示例！")


if __name__ == "__main__":
    main()
`,
    extras: [
      {
        fileName: 'turtle_demo.py',
        label: '小海龟绘图示例',
        content: TURTLE_DEMO_SOURCE,
      },
      {
        fileName: 'star_demo.py',
        label: '小海龟五角星示例',
        content: STAR_DEMO_SOURCE,
      },
    ],
  },
}
