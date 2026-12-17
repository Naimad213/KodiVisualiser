import "@fontsource-variable/montserrat/wght.css";
import { mount } from "svelte";
import App from "./App.svelte";
import "./app.css";
import { theme } from "./view/theme.svelte";

theme.start();

export default mount(App, { target: document.getElementById("app")! });
