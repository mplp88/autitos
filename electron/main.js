import { app, BrowserWindow, dialog } from 'electron';
import { startServer } from '../server/index.js';

let mainWindow = null;
let gameServer = null;

const PORT = 3000;

async function createWindow() {
  try {
    // Inicia el servidor para que el anfitrión también pueda jugar.
    gameServer = await startServer(PORT, '0.0.0.0');

    mainWindow = new BrowserWindow({
      width: 1280,
      height: 800,
      minWidth: 800,
      minHeight: 600,
      title: 'Autitos Racing',
      backgroundColor: '#171717',
      autoHideMenuBar: true,

      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    mainWindow.webContents.openDevTools();

    mainWindow.webContents.on(
      'did-fail-load',
      (event, errorCode, errorDescription, validatedURL) => {
        console.error('Error cargando página:', {
          errorCode,
          errorDescription,
          validatedURL,
        });
      },
    );

    mainWindow.webContents.on('did-finish-load', () => {
      console.log('Página cargada correctamente');
    });

    mainWindow.webContents.on('console-message', (event, details) => {
      console.log('Consola del juego:', details.message);
    });

    await mainWindow.loadURL(`http://127.0.0.1:${PORT}`);

    mainWindow.on('closed', () => {
      mainWindow = null;
    });
  } catch (error) {
    console.error('Error iniciando el juego:', error);

    await dialog.showMessageBox({
      type: 'error',
      title: 'Error',
      message: 'No se pudo iniciar el servidor del juego.',
      detail: error.message,
    });

    app.quit();
  }
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', async (event) => {
  if (gameServer) {
    event.preventDefault();

    const server = gameServer;
    gameServer = null;

    try {
      await server.close();
    } catch (error) {
      console.error('Error cerrando el servidor:', error);
    }

    app.exit(0);
  }
});
