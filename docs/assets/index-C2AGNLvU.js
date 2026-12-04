(function(){let e=document.createElement(`link`).relList;if(e&&e.supports&&e.supports(`modulepreload`))return;for(let e of document.querySelectorAll(`link[rel="modulepreload"]`))n(e);new MutationObserver(e=>{for(let t of e)if(t.type===`childList`)for(let e of t.addedNodes)e.tagName===`LINK`&&e.rel===`modulepreload`&&n(e)}).observe(document,{childList:!0,subtree:!0});function t(e){let t={};return e.integrity&&(t.integrity=e.integrity),e.referrerPolicy&&(t.referrerPolicy=e.referrerPolicy),t.credentials=e.crossOrigin===`use-credentials`?`include`:e.crossOrigin===`anonymous`?`omit`:`same-origin`,t}function n(e){if(e.ep)return;e.ep=!0;let n=t(e);fetch(e.href,n)}})();var{createEditor:e,createViewer:t}=await import(new URL(`opticm.min.js`,document.baseURI).href),n=document.querySelector(`#status`),r=()=>document.querySelector(`input[name="language"]:checked`).value,i=()=>document.querySelector(`input[name="code-language"]:checked`).value,a=()=>document.querySelector(`input[name="color-scheme"]:checked`).value,o=document.querySelector(`#extensions`),s=document.querySelector(`#static-line-highlighting`),c=document.querySelector(`#highlight-lines`),l=document.querySelector(`#preview-print`),u=document.querySelector(`#print-preview`),d=document.querySelector(`#print-output`),f=()=>Object.fromEntries(Array.from(o.querySelectorAll(`input[type="checkbox"]`),e=>[e.name,e.checked])),p={javascript:`// A greeter with two moods and a fallback for invalid input.
function showMessage(message) {
	console.log(message);
}

class Greeter {
	prefix = "Hello";
	static count = 0;

	greet(name, mood) {
		try {
			if (name === null || name === "") {
				name = "guest";
			} else if (!isName(name)) {
				throw new Error("Names must start with a capital letter.");
			} else if (mood === "happy") {
				showMessage("Welcome!");
			} else {
				showMessage("Hello, " + name);
			}
			const message = makeGreeting(this.prefix, name, mood);
			let remaining = 2;
			while (remaining > 0) {
				showMessage(message);
				remaining--;
			}
		} catch (error) {
			showMessage(error.message);
		} finally {
			Greeter.count++;
		}
	}
}

const makeGreeting = function (prefix, name, mood) {
	switch (mood) {
		case "happy":
			return prefix + ", " + name + "!";
		default:
			return prefix + ", " + name;
	}
};

const options = { enabled: true, name: "Opticm" };
const { enabled, name } = options;
const { name: displayName } = options;
const isName = value => /^[A-Z]/.test(value);

function runDemo() {
	// The attempt counter uses function-scoped var for comparison with let and const.
	var attempts = 0;
	const greeter = new Greeter();
	const names = [name, "invalid", null];
	if (enabled) {
		showMessage("Testing " + displayName);
		for (let index = 0; index < names.length; index++) {
			greeter.greet(names[index], index === 0 ? "happy" : "quiet");
			attempts++;
		}
	} else {
		showMessage("Greetings are disabled.");
	}
	do {
		showMessage("Countdown: " + attempts);
		attempts--;
	} while (attempts > 0);
}

runDemo();`,java:`import java.io.BufferedReader;
import java.io.IOException;
import java.io.StringReader;

// A greeter with two moods and a fallback for invalid input.
interface Greeting {
	void greet(String name, Mood mood);
}

enum Mood { HAPPY, QUIET }
record Person(String name, int age) {}

class Greeter implements Greeting {
	private final String prefix = "Hello";
	private static int count = 0;

	@Override
	public void greet(String name, Mood mood) {
		count++;
		char punctuation = switch (mood) {
			case HAPPY -> '!';
			case QUIET -> '.';
		};
		String message = prefix + ", " + name + punctuation;
		int remaining = 2;
		while (remaining > 0) {
			if (name != null && !name.isEmpty()) {
				showMessage(message);
			} else if (name == null) {
				showMessage("Hello, guest");
			} else if (mood == Mood.HAPPY) {
				showMessage("Welcome!");
			} else {
				showMessage("Hello, guest");
			}
			remaining--;
		}
	}

	static void showMessage(String message) {
		System.out.println(message);
	}

	static String readName(String input) throws IOException {
		try (BufferedReader reader = new BufferedReader(new StringReader(input))) {
			String name;
			do {
				name = reader.readLine();
			} while (name != null && name.isBlank());
			return name;
		}
	}

	public static void main(String[] args) {
		try {
			final Person person = new Person(readName("Opticm"), 20);
			final Greeting greeter = new Greeter();
			Mood[] moods = Mood.values();
			for (Mood mood : moods) {
				greeter.greet(person.name(), mood);
			}
			for (int index = 0; index < args.length; index++) {
				switch (args[index]) {
					case "--quiet":
						greeter.greet(person.name(), Mood.QUIET);
						break;
					default:
						greeter.greet(args[index], Mood.HAPPY);
				}
			}
		} catch (IOException error) {
			showMessage(error.getMessage());
		} finally {
			showMessage("Greetings sent: " + count);
		}
	}
}`},m,h=[],g=i();try{let _=async(t,n)=>{let i=await e(document.querySelector(`#editor`),{language:r(),codeLanguage:n,colorScheme:a(),value:t,fontSize:18,...f()});return i.setSettings({...f(),colorScheme:a()}),i.setHighlightedLines(h),i};m=await _(p[g],g),s.onsubmit=e=>{if(e.preventDefault(),!m)return;let t=c.value.trim(),r=t?t.split(`,`).map(e=>e.trim()):[],i=r.map(Number);r.some(e=>!/^\d+$/.test(e))||i.some(e=>!Number.isSafeInteger(e)||e<1||e>m.getLineCount())?n.textContent=`Enter line numbers from 1 to ${m.getLineCount()}, separated by commas.`:(h=[...new Set(i)].map(e=>e-1),m.setHighlightedLines(h),n.textContent=h.length?`Line highlights applied.`:`Line highlights cleared.`)},s.querySelector(`button`).disabled=!1,document.querySelector(`#language`).onchange=()=>m.setSettings({language:r()}),document.querySelector(`#appearance`).onchange=()=>m?.setSettings({colorScheme:a()}),document.querySelector(`#code-language`).onchange=async()=>{let e=i();if(e!==g){m&&=(p[g]=m.getValue(),m.destroy(),null),g=e;try{m=await _(p[g],g),n.textContent=`Switched to ${g}.`}catch(e){n.textContent=e.stack||e.message}}},o.onchange=()=>m?.setSettings(f()),document.querySelector(`#undo`).onclick=()=>m.execute(`undo`),document.querySelector(`#paste`).onmousedown=e=>e.preventDefault(),document.querySelector(`#paste`).onclick=async()=>{let e=m.getSettings();if(e.disabled||e.readOnly){n.textContent=`Paste is disabled while the editor is read-only or disabled.`;return}let t=m.getValue();try{m.execute(`paste`),await new Promise(e=>setTimeout(e,50)),n.textContent=m.getValue()===t?`No text change detected. Your browser may block the Paste button. Try Ctrl+V or Command+V in the editor. Pasting identical text may also leave it unchanged.`:`Editor text changed after Paste.`}catch(e){n.textContent=`Paste failed: `+e.message}},document.querySelector(`#format`).onclick=()=>m.execute(`format`),document.querySelector(`#analysis`).onclick=async()=>{n.textContent=JSON.stringify(await m.analyzeNow(),null,2)},l.onclick=async()=>{if(!m)return;l.disabled=!0;let e=document.createElement(`div`);e.className=`print-staging`,e.setAttribute(`aria-hidden`,`true`),document.body.append(e);let r;try{let n=document.querySelector(`#editor`).clientWidth,{syntaxHighlight:i,semanticHighlight:o,structureHighlight:s,declarationHighlight:c,referenceHighlight:l,functionLineNumbers:p,rulers:_}=f();r=await t(e,{value:m.getValue(),codeLanguage:g,colorScheme:a(),syntaxHighlight:i,semanticHighlight:o,structureHighlight:s,declarationHighlight:c,referenceHighlight:l,rulers:_,lineNumbers:p?`function`:`absolute`,lineWrapping:!0}),r.setHighlightedLines(h);let v=await r.createPrintBlock({width:n});v.style.width=n+`px`,d.replaceChildren(v),u.hidden=!1,document.querySelector(`#print-preview-title`).focus()}catch(e){n.textContent=`Print preview failed: `+e.message,n.scrollIntoView({block:`nearest`})}finally{r?.destroy(),e.remove(),l.disabled=!1}},l.disabled=!1;for(let e of[`readonly`,`disabled`])document.querySelector(`#`+e).onclick=()=>{let t=e===`readonly`?`readOnly`:e;m.setSettings({[t]:!m.getSettings()[t]}),n.textContent=JSON.stringify(m.getState())};document.querySelector(`#recreate`).onclick=async()=>{let e=m.getValue();m.destroy(),m=await _(e,g),n.textContent=`Editor recreated.`},n.textContent=`Ready. Try IME input, search, completion, and resizing.`}catch(e){n.textContent=e.stack}