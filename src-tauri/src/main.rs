// En release no hay consola: la ventana no debe abrirse detrás de una salida de texto.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    cinevia_lib::run()
}
